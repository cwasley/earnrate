import Darwin
import Foundation

// The engine's strict schema needs every key, including explicit nulls and
// unrecognized fields that a Swift model would otherwise silently discard.
typealias SpendFields = [String: SpendValue]

enum SpendValue: Codable, Hashable {
    case null, bool(Bool), integer(Int), string(String), array([SpendValue]), object(SpendFields)

    init(from decoder: Decoder) throws {
        let value = try decoder.singleValueContainer()
        if value.decodeNil() { self = .null }
        else if let n = try? value.decode(Int.self) { self = .integer(n) }
        else if let s = try? value.decode(String.self) { self = .string(s) }
        else if let b = try? value.decode(Bool.self) { self = .bool(b) }
        else if let a = try? value.decode([SpendValue].self) { self = .array(a) }
        else { self = .object(try value.decode(SpendFields.self)) }
    }

    func encode(to encoder: Encoder) throws {
        var value = encoder.singleValueContainer()
        switch self {
        case .null: try value.encodeNil()
        case .bool(let b): try value.encode(b)
        case .integer(let n): try value.encode(n)
        case .string(let s): try value.encode(s)
        case .array(let a): try value.encode(a)
        case .object(let o): try value.encode(o)
        }
    }
}

struct SpendingReview: Encodable {
    let today: String
    let spending: [String: Double]
    var totals: SpendFields?
    var evidence: [String: SpendingSource]
    var editedKeys: Set<String> = []
    var copyOn = true
    var selected: [String]?
    var revision: String?
    var expanded: Bool?
    var policy: SpendingApplication.Policy?
    var keys: [String]?

    func call<T: Decodable>(_ name: String, engine: Engine, wallet: Data? = nil) async throws -> T {
        let payload = try JSONEncoder().encode(self)
        guard var fields = try JSONSerialization.jsonObject(with: payload) as? [String: Any]
        else { throw SpendFailure.corrupt }
        if let wallet { fields["wallet"] = try JSONSerialization.jsonObject(with: wallet) }
        if name == "mySpending" { fields = ["spending": spending, "review": fields] }
        let json = try JSONSerialization.data(withJSONObject: fields)
        let data = try await engine.call(name, String(decoding: json, as: UTF8.self))
        return try JSONDecoder().decode(T.self, from: data)
    }
}

struct SpendSection: Codable, Equatable {
    let version: Int
    var totals: SpendFields
    var sources: [String: SpendingSource]?
    var sourceRestoreID: UUID?

    mutating func attribute(_ rows: [String: SpendingSource], restoreID: UUID?) {
        sources = rows.isEmpty ? nil : rows
        sourceRestoreID = rows.isEmpty ? nil : restoreID
    }
}

struct SpendEvidence: Codable, Hashable {
    enum Source: String, Codable { case tap, manual }

    var source: Source
    var capturedDay: String
    var generation: Int
    var approximate: Bool
    var pairedID: UUID?
    var contribution: SpendFields?
}

enum SpendFailure: Error, Equatable {
    case locked, failed, corrupt, future, underflow, conflict
}

struct SpendStore {
    typealias Saved = ApplePayLog.Saved

    struct Snapshot {
        let bytes: Data?
        let marker: Data?
        let saved: Saved
    }

    private struct History: Encodable {
        let id: UUID
        let state: PurchaseEntry.State
        let merchant: String
        let amount: Double
        let cardId: String?
        let day: String
        let kind: String?
        let kindFrom: String?
        let capturedAtMs: Int
        let sequence: Int
    }

    private struct Request: Encodable {
        let today: String
        var totals: SpendFields
        var entries: [History]?
        var prior: [SpendFields]?
        var replacement: [SpendFields]?
        var clearAtMs: Int?
    }

    private struct Response: Decodable {
        struct Row: Decodable {
            let id: UUID
            let contribution: SpendFields
        }
        let ok: Bool
        let problem: String?
        let totals: SpendFields?
        let contributions: [Row]?
    }

    let files: SpendFiles
    let engine: Engine
    var unlocked: () -> Bool

    private func call(_ name: String, _ request: Request) async throws -> Response {
        let json = try JSONEncoder().encode(request)
        let data = try await engine.call(name, String(decoding: json, as: UTF8.self))
        let answer = try JSONDecoder().decode(Response.self, from: data)
        guard answer.ok else {
            switch answer.problem {
            case "unsupported-version": throw SpendFailure.future
            case "underflow": throw SpendFailure.underflow
            default: throw SpendFailure.corrupt
            }
        }
        return answer
    }

    private func migrate(_ legacy: Saved, today: String) async throws -> Saved {
        var saved = legacy
        var history: [History] = []
        for i in saved.entries.indices {
            let entry = saved.entries[i]
            let day = Day.text(entry.date)
            saved.entries[i].spending = SpendEvidence(source: .tap, capturedDay: day, generation: 0, approximate: true)
            let ms = entry.date.timeIntervalSince1970 * 1000
            guard ms >= 0, ms <= 9_007_199_254_740_991, entry.amount > 0,
                  [.nothing, .recorded, .needsKind].contains(entry.state) else { continue }
            history.append(History(
                id: entry.id, state: entry.state, merchant: entry.merchant, amount: entry.amount,
                cardId: entry.cardId, day: day, kind: entry.kind, kindFrom: entry.kindFrom,
                capturedAtMs: Int(ms), sequence: i
            ))
        }
        let initial: SpendFields = [
            "version": .integer(2), "generation": .integer(0), "coverageStart": .null,
            "migrationComplete": .bool(false), "clearedAtMs": .null, "monthly": .array([]), "daily": .array([])
        ]
        let result = try await call("backfillSpending", Request(today: today, totals: initial, entries: history))
        guard var totals = result.totals, let rows = result.contributions else { throw SpendFailure.corrupt }
        for row in rows {
            guard let index = saved.entries.firstIndex(where: { $0.id == row.id }),
                  saved.entries[index].spending?.contribution == nil else { throw SpendFailure.corrupt }
            saved.entries[index].spending?.contribution = row.contribution
        }
        // Neither a full raw log nor a missing eligible purchase proves a continuous history.
        let active = saved.entries.filter { [.nothing, .recorded, .needsKind].contains($0.state) }
        let safe = saved.entries.count < ApplePayLog.kept && rows.count == active.count
        let oldest = active.compactMap { $0.spending?.capturedDay }.min()
        let start = safe ? oldest ?? today : today
        guard let date = Day.date(String(start.prefix(7)) + "-01"),
              let next = Calendar(identifier: .gregorian).date(byAdding: .month, value: 1, to: date)
        else { throw SpendFailure.corrupt }
        totals["coverageStart"] = .string(Day.text(next))
        saved.spending = SpendSection(version: 1, totals: totals)
        return saved
    }

    func fold(_ section: SpendSection, today: String, prior: [SpendFields] = [], replacement: [SpendFields] = []) async throws -> SpendSection {
        if section.version > 1 { throw SpendFailure.future }
        guard section.version == 1, section.totals["migrationComplete"] == .bool(true) else { throw SpendFailure.corrupt }
        let request = Request(today: today, totals: section.totals, prior: prior, replacement: replacement)
        guard let totals = try await call("foldSpending", request).totals else { throw SpendFailure.corrupt }
        var next = section
        next.totals = totals
        return next
    }

    private func firstRetainedDay(_ section: SpendSection) throws -> String {
        guard case .string(let month) = section.totals["retentionMonth"],
              let date = Day.date(month + "-01"),
              let first = Calendar(identifier: .gregorian).date(byAdding: .month, value: -23, to: date)
        else { throw SpendFailure.corrupt }
        return Day.text(first)
    }

    func checked(_ input: Saved, today: String) async throws -> Saved {
        guard let section = input.spending, case .integer(let generation) = section.totals["generation"],
              input.entries.count <= ApplePayLog.kept else { throw SpendFailure.corrupt }
        let retained = try firstRetainedDay(section)
        var identities = Set<UUID>()
        var attached: [SpendFields] = []
        for entry in input.entries {
            guard identities.insert(entry.id).inserted, let evidence = entry.spending,
                  let date = Day.date(evidence.capturedDay), Day.text(date) == evidence.capturedDay,
                  evidence.generation >= 0, evidence.generation <= generation else { throw SpendFailure.corrupt }
            if let paired = evidence.pairedID, !identities.insert(paired).inserted { throw SpendFailure.corrupt }
            guard let value = evidence.contribution else { continue }
            guard [.nothing, .recorded, .needsKind].contains(entry.state), let card = entry.cardId,
                  value["cardId"] == .string(card), value["day"] == .string(evidence.capturedDay),
                  value["generation"] == .integer(evidence.generation) else { throw SpendFailure.corrupt }
            // A fold before this save may already have pruned a subscription claim.
            if evidence.capturedDay >= retained { attached.append(value) }
        }
        // Raw eviction can leave more totals than attached evidence. Every live
        // attachment must still be removable before the next pruning pass.
        if !attached.isEmpty { _ = try await fold(section, today: today, prior: attached) }
        var current = try await fold(section, today: today)
        if let sources = current.sources {
            var verified: [String: SpendingSource] = [:]
            if current.sourceRestoreID == input.restoreID {
                let review = SpendingReview(today: today, spending: sources.mapValues(\.amount),
                                            totals: current.totals, evidence: sources,
                                            selected: [], revision: "", policy: .cancel)
                // A source the engine can't be asked about is retired; one it
                // couldn't answer for this time stays, and every reader checks
                // it again.
                do {
                    let result: SpendingApplication = try await review.call("applyLogged", engine: engine)
                    verified = result.evidence
                } catch is EncodingError {
                    verified = [:]
                } catch {
                    verified = sources
                }
            }
            current.attribute(verified, restoreID: input.restoreID)
        }
        let cutoff = try firstRetainedDay(current)
        var saved = input
        saved.spending = current
        for i in saved.entries.indices {
            if let day = saved.entries[i].spending?.capturedDay, day < cutoff {
                saved.entries[i].spending?.contribution = nil
            }
        }
        return saved
    }

    func read() throws -> Snapshot {
        guard unlocked() else { throw SpendFailure.locked }
        let marker = try files.read(.format)
        if let marker, marker != Data("1".utf8) {
            if let version = Int(String(decoding: marker, as: UTF8.self)), version > 1 { throw SpendFailure.future }
            throw SpendFailure.corrupt
        }
        guard let data = try files.read(.log) else {
            guard marker == nil else { throw SpendFailure.corrupt }
            return Snapshot(bytes: nil, marker: nil, saved: Saved())
        }
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw SpendFailure.corrupt }
        if let field = object["spending"] {
            guard let section = field as? [String: Any], let version = section["version"] as? Int else { throw SpendFailure.corrupt }
            if version > 1 { throw SpendFailure.future }
            guard let totals = section["totals"] as? [String: Any], let aggregate = totals["version"] as? Int
            else { throw SpendFailure.corrupt }
            if aggregate > 2 { throw SpendFailure.future }
            guard version == 1, aggregate == 2, Set(section.keys).isSubset(of: ["version", "totals", "sources", "sourceRestoreID"])
            else { throw SpendFailure.corrupt }
        } else if marker != nil { throw SpendFailure.corrupt }
        guard let saved = try? JSONDecoder().decode(Saved.self, from: data),
              saved.entries.count <= ApplePayLog.kept,
              Set(saved.entries.map(\.id)).count == saved.entries.count,
              saved.spending != nil || saved.entries.allSatisfy({ $0.spending == nil })
        else { throw SpendFailure.corrupt }
        return Snapshot(bytes: data, marker: marker, saved: saved)
    }

    // Call after unlock before draining, and again on foreground or calendar change.
    func prepare(today: String) async throws -> Snapshot {
        let snapshot = try read()
        _ = try waiting()
        var next = snapshot.saved
        if next.spending == nil { next = try await migrate(next, today: today) }
        return try await save(next, over: snapshot, today: today)
    }

    func save(_ next: Saved, over snapshot: Snapshot, today: String) async throws -> Snapshot {
        try replace(try await checked(next, today: today), over: snapshot)
    }

    private func validate(_ snapshot: Snapshot) throws {
        guard unlocked() else { throw SpendFailure.locked }
        guard try files.read(.format) == snapshot.marker, try files.read(.log) == snapshot.bytes
        else { throw SpendFailure.conflict }
    }

    private func replace(_ saved: Saved, over snapshot: Snapshot) throws -> Snapshot {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        let bytes = try encoder.encode(saved)
        try validate(snapshot)
        if bytes != snapshot.bytes { try files.replace(.log, with: bytes) }
        // Only a committed section establishes the marker. If interrupted here,
        // the next prepare validates that section and repairs the marker without replay.
        let marker = Data("1".utf8)
        if snapshot.marker == nil { try files.replace(.format, with: marker) }
        return Snapshot(bytes: bytes, marker: marker, saved: saved)
    }

    func clear(over snapshot: Snapshot, today: String, at boundary: Int) async throws -> Snapshot {
        var saved = snapshot.saved
        guard let section = saved.spending else { throw SpendFailure.corrupt }
        let request = Request(today: today, totals: section.totals, clearAtMs: boundary)
        guard let totals = try await call("foldSpending", request).totals else { throw SpendFailure.corrupt }
        saved.spending = SpendSection(version: section.version, totals: totals)
        for i in saved.entries.indices {
            saved.entries[i].spending?.contribution = nil
            saved.entries[i].tapValuation = nil
        }
        saved.refreshMatches()
        return try await save(saved, over: snapshot, today: today)
    }

    // Retire replaced sources before writing amounts. Once amounts are durable,
    // interruption can lose a source but cannot revive an earlier attribution.
    func saveSources(_ sources: [String: SpendingSource], over original: Snapshot,
                     saveAmounts: (Set<String>) throws -> Void) throws {
        var snapshot = original
        let previous = snapshot.saved.spending?.sources ?? [:]
        let kept = previous.filter { sources[$0.key] == $0.value }
        func write(_ rows: [String: SpendingSource]) throws {
            var saved = snapshot.saved
            guard saved.spending != nil else { throw SpendFailure.conflict }
            saved.spending?.attribute(rows, restoreID: saved.restoreID)
            snapshot = try replace(saved, over: snapshot)
        }
        if kept != previous {
            try write(kept)
        } else {
            try validate(snapshot)
        }
        try saveAmounts(Set(kept.keys))
        // Amounts are durable. A failed attribution write leaves only verified rows.
        if kept != sources { try? write(sources) }
    }

    func waiting() throws -> [ApplePayLog.Tap] {
        guard let data = try files.read(.waiting) else { return [] }
        guard let taps = try? JSONDecoder().decode([ApplePayLog.Tap].self, from: data) else { throw SpendFailure.corrupt }
        return taps
    }
}

struct SpendFiles {
    enum File: String {
        case log = "apple-pay-log.json"
        case journal = "purchase-journal.json"
        case waiting = "apple-pay-waiting.json"
        case format = "apple-pay-log-format"

        var protection: FileProtectionType {
            self == .waiting ? .completeUntilFirstUserAuthentication : .complete
        }

        // Resource values name the class with other raw values
        // ("NSURLFileProtectionComplete"), so compare the typed values.
        func holds(_ found: URLFileProtection?) -> Bool {
            found == (self == .waiting ? .completeUntilFirstUserAuthentication : .complete)
        }
    }

    let directory: URL
    #if DEBUG
    var beforeReplace: ((File) throws -> Void)?
    #endif

    func url(_ file: File) -> URL { directory.appending(path: file.rawValue) }

    private func secure(_ url: URL, as file: File) throws {
        var target = url
        var keys: Set<URLResourceKey> = [.isExcludedFromBackupKey]
        #if !targetEnvironment(simulator)
        keys.insert(.fileProtectionKey)
        #endif
        let current = try target.resourceValues(forKeys: keys)
        #if !targetEnvironment(simulator)
        if !file.holds(current.fileProtection) {
            try FileManager.default.setAttributes([.protectionKey: file.protection], ofItemAtPath: url.path)
        }
        #endif
        if current.isExcludedFromBackup != true {
            var changes = URLResourceValues()
            changes.isExcludedFromBackup = true
            try target.setResourceValues(changes)
        }
        target.removeAllCachedResourceValues()
        let verified = try target.resourceValues(forKeys: keys)
        guard verified.isExcludedFromBackup == true else { throw SpendFailure.failed }
        #if !targetEnvironment(simulator)
        guard file.holds(verified.fileProtection) else { throw SpendFailure.failed }
        #endif
    }

    func read(_ file: File) throws -> Data? {
        let path = url(file)
        do {
            let data = try Data(contentsOf: path)
            do { try secure(path, as: file) } catch { throw SpendFailure.failed }
            return data
        } catch CocoaError.fileReadNoSuchFile {
            return nil
        } catch {
            throw SpendFailure.failed
        }
    }

    func replace(_ file: File, with bytes: Data) throws {
        let manager = FileManager.default
        let target = url(file)
        let temporary = directory.appending(path: ".\(file.rawValue).writing")
        do {
            try manager.createDirectory(at: directory, withIntermediateDirectories: true)
            if manager.fileExists(atPath: temporary.path) { try manager.removeItem(at: temporary) }
            guard manager.createFile(atPath: temporary.path, contents: nil, attributes: [.protectionKey: file.protection])
            else { throw SpendFailure.failed }
            defer { try? manager.removeItem(at: temporary) }
            // The staging inode must already be excluded before it holds any private bytes.
            try secure(temporary, as: file)
            let handle = try FileHandle(forWritingTo: temporary)
            try handle.write(contentsOf: bytes)
            try handle.synchronize()
            try handle.close()
            try secure(temporary, as: file)
            #if DEBUG
            try beforeReplace?(file)
            #endif
            guard rename(temporary.path, target.path) == 0 else { throw SpendFailure.failed }
            try secure(target, as: file)
        } catch {
            throw SpendFailure.failed
        }
    }
}
