import Foundation

nonisolated struct ProbeTable {
  let label: String
  let line: String

  private struct Snapshot: Decodable {
    struct Sheet: Decodable {
      struct Row: Decodable {
        let label: String
        let line: String
        let shortLine: String?
      }

      let from: String
      let rows: [Row]
    }

    struct Empty: Decodable {
      let short: String
    }

    let sheets: [Sheet]
    let empty: Empty?
  }

  static func decode(_ data: Data) throws -> Self {
    let snapshot = try JSONDecoder().decode(Snapshot.self, from: data)
    if let empty = snapshot.empty {
      return Self(label: "Empty", line: empty.short)
    }
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = "yyyy-MM-dd"
    let today = formatter.string(from: Date())
    let sheet = snapshot.sheets.last { $0.from <= today } ?? snapshot.sheets.first
    guard let row = sheet?.rows.first else { throw CocoaError(.fileReadCorruptFile) }
    return Self(label: row.label, line: row.shortLine ?? row.line)
  }
}

nonisolated struct ProbePacket: Codable {
  let revision: Int64
  let data: Data

  init(_ data: Data) {
    revision = Self.now
    self.data = data
  }

  static var now: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

  func stats(_ bytes: Int) -> String {
    "r\(revision) json=\(data.count) packet=\(bytes) elapsed=\(Self.now - revision)ms"
  }

  #if os(watchOS)
  static func file(_ name: String = "probe.plist") throws -> URL {
    guard let group = FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: "group.dev.earnrate.app.watch"
    ) else { throw CocoaError(.fileNoSuchFile) }
    return group.appending(path: name)
  }

  static func cached() throws -> Self {
    try PropertyListDecoder().decode(Self.self, from: Data(contentsOf: file()))
  }
  #endif
}
