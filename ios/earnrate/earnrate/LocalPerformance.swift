#if DEBUG || EARNRATE_PREVIEW
import Foundation
import os

nonisolated struct PerformanceSummary: Codable, Equatable, Sendable {
    struct Exits: Codable, Equatable, Sendable {
        let memoryPressure: Int
        let assertionTimeout: Int
        let suspendedWithLockedFile: Int
    }

    struct Network: Codable, Equatable, Sendable {
        let uploadedBytes: Double
        let downloadedBytes: Double
    }

    let day: Int
    var cpuSeconds: Double?
    var locationSeconds: Double?
    var network: Network?
    var exits: Exits?

    mutating func merge(_ newer: Self) {
        cpuSeconds = newer.cpuSeconds ?? cpuSeconds
        locationSeconds = newer.locationSeconds ?? locationSeconds
        network = newer.network ?? network
        exits = newer.exits ?? exits
    }
}

nonisolated enum PerformanceReport {
    static let maxBytes = 8 * 1024

    static func day(_ date: Date) -> Int {
        Int((date.timeIntervalSince1970 / 86_400).rounded(.down))
    }

    static func recent(_ rows: [PerformanceSummary], now: Date) -> [PerformanceSummary] {
        let today = day(now)
        var days: [Int: PerformanceSummary] = [:]
        for row in rows where (today - 6...today).contains(row.day) {
            days[row.day, default: PerformanceSummary(day: row.day)].merge(row)
        }
        return days.values.sorted { $0.day > $1.day }
    }

    static func encode(_ rows: [PerformanceSummary]) -> Data? {
        guard let data = try? JSONEncoder().encode(rows), data.count <= maxBytes else { return nil }
        return data
    }

    static func decode(_ data: Data) -> [PerformanceSummary]? {
        guard data.count <= maxBytes else { return nil }
        return try? JSONDecoder().decode([PerformanceSummary].self, from: data)
    }

    static func text(_ rows: [PerformanceSummary]) -> String {
        rows.map { row in
            let date = Date(timeIntervalSince1970: Double(row.day) * 86_400)
            var lines = [date.formatted(.iso8601.year().month().day().dateSeparator(.dash))]
            if let cpu = row.cpuSeconds { lines.append("CPU: \(number(cpu)) s") }
            if let location = row.locationSeconds { lines.append("Location activity: \(number(location)) s") }
            if let network = row.network {
                lines.append("Uploaded: \(number(network.uploadedBytes)) bytes")
                lines.append("Downloaded: \(number(network.downloadedBytes)) bytes")
            }
            if let exits = row.exits {
                lines.append("Memory pressure exits: \(exits.memoryPressure)")
                lines.append("Assertion timeout exits: \(exits.assertionTimeout)")
                lines.append("Locked file exits: \(exits.suspendedWithLockedFile)")
            }
            return lines.joined(separator: "\n")
        }.joined(separator: "\n\n")
    }

    private static func number(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0...2)))
    }
}
#endif

nonisolated enum PerformanceSignposts {
    #if DEBUG || EARNRATE_PREVIEW
    private static let signposter = OSSignposter(subsystem: "dev.earnrate.app", category: "Performance")
    #endif

    static func begin(_ name: StaticString) -> () -> Void {
        #if DEBUG || EARNRATE_PREVIEW
        let state = signposter.beginInterval(name, id: signposter.makeSignpostID())
        return { signposter.endInterval(name, state) }
        #else
        return {}
        #endif
    }

    static func event(_ name: StaticString) {
        #if DEBUG || EARNRATE_PREVIEW
        signposter.emitEvent(name)
        #endif
    }
}

#if (DEBUG || EARNRATE_PREVIEW) && os(iOS)
import MetricKit
import SwiftUI

@MainActor
final class LocalPerformance: NSObject, MXMetricManagerSubscriber {
    static let shared = LocalPerformance()

    private let directory = URL.applicationSupportDirectory.appending(path: "performance", directoryHint: .isDirectory)
    private var file: URL { directory.appending(path: "daily.json") }

    func start() {
        MXMetricManager.shared.add(self)
        _ = record([])
    }

    nonisolated func didReceive(_ payloads: [MXMetricPayload]) {
        let summaries = payloads.compactMap(Self.summary)
        Task { @MainActor in _ = record(summaries) }
    }

    func report() -> String {
        PerformanceReport.text(record([]))
    }

    private func record(_ summaries: [PerformanceSummary]) -> [PerformanceSummary] {
        do {
            let old = try read()
            let current = PerformanceReport.recent(old + summaries, now: .now)
            if current != old, let data = PerformanceReport.encode(current) {
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                var folder = directory
                var values = URLResourceValues()
                values.isExcludedFromBackup = true
                try folder.setResourceValues(values)
                try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            }
            return current
        } catch {
            return []
        }
    }

    private func read() throws -> [PerformanceSummary] {
        let handle: FileHandle
        do {
            handle = try FileHandle(forReadingFrom: file)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile {
            return []
        }
        defer { try? handle.close() }
        guard let data = try handle.read(upToCount: PerformanceReport.maxBytes + 1) else { return [] }
        return PerformanceReport.decode(data) ?? []
    }

    nonisolated private static func summary(_ payload: MXMetricPayload) -> PerformanceSummary? {
        var row = PerformanceSummary(day: PerformanceReport.day(payload.timeStampEnd))
        row.cpuSeconds = finite(payload.cpuMetrics?.cumulativeCPUTime.converted(to: .seconds).value)
        if let location = payload.locationActivityMetrics {
            row.locationSeconds = finite([
                location.cumulativeBestAccuracyTime,
                location.cumulativeBestAccuracyForNavigationTime,
                location.cumulativeNearestTenMetersAccuracyTime,
                location.cumulativeHundredMetersAccuracyTime,
                location.cumulativeKilometerAccuracyTime,
                location.cumulativeThreeKilometersAccuracyTime,
            ].reduce(0) { $0 + $1.converted(to: .seconds).value })
        }
        if let network = payload.networkTransferMetrics,
           let up = finite(network.cumulativeWifiUpload.converted(to: .bytes).value +
                           network.cumulativeCellularUpload.converted(to: .bytes).value),
           let down = finite(network.cumulativeWifiDownload.converted(to: .bytes).value +
                             network.cumulativeCellularDownload.converted(to: .bytes).value) {
            row.network = .init(uploadedBytes: up, downloadedBytes: down)
        }
        if let exits = payload.applicationExitMetrics?.backgroundExitData {
            row.exits = .init(memoryPressure: Int(exits.cumulativeMemoryPressureExitCount),
                              assertionTimeout: Int(exits.cumulativeBackgroundTaskAssertionTimeoutExitCount),
                              suspendedWithLockedFile: Int(exits.cumulativeSuspendedWithLockedFileExitCount))
        }
        return row.cpuSeconds != nil || row.locationSeconds != nil || row.network != nil || row.exits != nil ? row : nil
    }

    nonisolated private static func finite(_ value: Double?) -> Double? {
        guard let value, value.isFinite, value >= 0 else { return nil }
        return value
    }
}

struct PerformanceReportView: View {
    let fixture: Bool
    @State private var report = ""

    var body: some View {
        List {
            Section {
                if report.isEmpty {
                    Text("No daily reports yet.").foregroundStyle(Color.inkSecondary)
                } else {
                    Text(verbatim: report)
                        .font(.body.monospacedDigit())
                        .textSelection(.enabled)
                    ShareLink(item: report) {
                        Label("Share report", systemImage: "square.and.arrow.up")
                    }
                }
            }
            .surfaceRows()
        }
        .canvasList()
        .navigationTitle("Performance report")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            #if DEBUG
            if fixture {
                let sample = PerformanceSummary(day: PerformanceReport.day(.now), cpuSeconds: 12, locationSeconds: 34,
                                                network: .init(uploadedBytes: 2_000, downloadedBytes: 8_000),
                                                exits: .init(memoryPressure: 1, assertionTimeout: 0, suspendedWithLockedFile: 0))
                report = PerformanceReport.text([sample])
                return
            }
            #endif
            report = LocalPerformance.shared.report()
        }
    }
}
#endif
