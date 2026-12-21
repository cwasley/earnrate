import Foundation

struct ShoppingSessionFile {
    enum Load {
        case saved(ShoppingSession.Trip)
        case missing
        case unavailable
        case invalid
    }

    private struct Record: Codable {
        let format: Int
        let id: String
        let started: Date
        let deadline: Date
    }

    let url: URL

    func load() -> Load {
        let data: Data
        do {
            data = try Data(contentsOf: url)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return .missing
        } catch {
            return .unavailable
        }
        guard let record = try? JSONDecoder().decode(Record.self, from: data),
              record.format == 1, !record.id.isEmpty,
              ShoppingLength.allCases.contains(where: {
                  abs(record.deadline.timeIntervalSince(record.started) - $0.seconds) < 0.001
              })
        else { return .invalid }
        return .saved(.init(id: record.id, started: record.started, deadline: record.deadline))
    }

    func save(_ trip: ShoppingSession.Trip) throws {
        let record = Record(format: 1, id: trip.id, started: trip.started, deadline: trip.deadline)
        let data = try JSONEncoder().encode(record)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        do {
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            var saved = url
            try saved.setResourceValues(values)
        } catch {
            clear()
            throw error
        }
    }

    func clear() {
        try? FileManager.default.removeItem(at: url)
    }
}
