import Foundation

// The card data's version, as catalog-version.json says it, in the app and
// on earnrate.dev.
nonisolated struct CatalogVersion: Codable, Equatable {
    let format: Int
    let version: String

    // "2026.11.17.2" is newer than "2026.11.17", and both than "2026.11.9".
    func isNewer(than other: String) -> Bool {
        let mine = version.split(separator: ".").map { Int($0) ?? 0 }
        let theirs = other.split(separator: ".").map { Int($0) ?? 0 }
        for i in 0..<max(mine.count, theirs.count) {
            let a = i < mine.count ? mine[i] : 0
            let b = i < theirs.count ? theirs[i] : 0
            if a != b { return a > b }
        }
        return false
    }
}

// The card data on this phone: the catalog that came with the app, and a
// newer one downloaded from earnrate.dev, if any, in Application Support.
// Each is the parsed catalog with its version, plus that version alone, so
// the two can be compared without reading either catalog.
nonisolated enum CardData {
    struct Source {
        let catalog: String
        let downloaded: Bool

        // An engine on this data. A download is loaded with the app's own
        // catalog beside it, for the facts a download never has.
        func engine() throws -> Engine {
            try Engine(catalog: catalog, bundle: downloaded ? CardData.bundled().catalog : nil, checks: CardData.checks())
        }
    }

    private static var folder: URL { URL.applicationSupportDirectory.appending(path: "card-data") }
    private static var storedCatalog: URL { folder.appending(path: "catalog.json") }
    private static var storedVersion: URL { folder.appending(path: "catalog-version.json") }

    static func bundledVersion() throws -> CatalogVersion {
        try JSONDecoder().decode(CatalogVersion.self, from: Data(Engine.resource("catalog-version", "json").utf8))
    }

    static func bundled() throws -> Source {
        Source(catalog: try Engine.resource("catalog", "json"), downloaded: false)
    }

    // A download newer than the app's own data, if one is stored; one an
    // app update has caught up with is deleted.
    static func downloaded() -> Source? {
        guard let data = try? Data(contentsOf: storedVersion),
              let stored = try? JSONDecoder().decode(CatalogVersion.self, from: data),
              let bundled = try? bundledVersion()
        else { return nil }
        guard stored.isNewer(than: bundled.version),
              let catalog = try? String(contentsOf: storedCatalog, encoding: .utf8)
        else {
            discard()
            return nil
        }
        return Source(catalog: catalog, downloaded: true)
    }

    // The catalog first, then its version, each written whole.
    static func save(_ catalog: String, _ version: CatalogVersion) throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data(catalog.utf8).write(to: storedCatalog, options: .atomic)
        try JSONEncoder().encode(version).write(to: storedVersion, options: .atomic)
    }

    // Where the app keeps the last version file's ETag, and a release its
    // engine couldn't read.
    static let etagKey = "cardDataETag"
    static let refusedKey = "cardDataRefused"

    static func discard() {
        try? FileManager.default.removeItem(at: folder)
        UserDefaults.standard.removeObject(forKey: etagKey)
    }

    // The `checks` of the last catalog-version.json earnrate.dev sent (the
    // day it last checked each card's issuer pages), kept apart from a
    // downloaded release so they apply to the app's own data too. The
    // engine decides what to use; a file without them removes them.
    private static var storedChecks: URL { URL.applicationSupportDirectory.appending(path: "card-checks.json") }

    static func checks() -> String? {
        try? String(contentsOf: storedChecks, encoding: .utf8)
    }

    static func saveChecks(_ checks: Data?) {
        if let checks {
            try? checks.write(to: storedChecks, options: .atomic)
        } else {
            try? FileManager.default.removeItem(at: storedChecks)
        }
    }

    // A file kept for the background refresh: readable once the phone has
    // been unlocked since it started, not before.
    enum Stored {
        case none
        case data(Data)
        case locked
    }

    static func stored(_ url: URL) -> Stored {
        guard FileManager.default.fileExists(atPath: url.path) else { return .none }
        guard let data = try? Data(contentsOf: url) else { return .locked }
        return .data(data)
    }

    // Whether the file now holds `data` (or, for nil, is gone).
    @discardableResult
    static func keep(_ data: Data?, at url: URL) -> Bool {
        if let data {
            return (try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])) != nil
        }
        guard FileManager.default.fileExists(atPath: url.path) else { return true }
        return (try? FileManager.default.removeItem(at: url)) != nil
    }

    // The `news` of the last catalog-version.json earnrate.dev sent (see
    // Announcements); a file without it removes it.
    static var storedNews: URL { URL.applicationSupportDirectory.appending(path: "news.json") }

    // Whether the last version file's `news` was kept. Until it is (an app
    // updated from 1.5.1, which kept the ETag but not the news, or a save
    // that failed), the ETag isn't sent, so a 304 can't leave it unsaved.
    static let newsSavedKey = "cardDataNewsSaved"

    static func saveNews(_ news: Data?) {
        UserDefaults.standard.set(keep(news, at: storedNews), forKey: newsSavedKey)
    }

    // An empty saved list also marks that the ETag covers the switches.
    static let featureOffKey = "cardDataFeatureOff"

    static func featureOff() -> [String] {
        UserDefaults.standard.stringArray(forKey: featureOffKey) ?? []
    }

    static func saveFeatureOff(_ off: [String]) {
        UserDefaults.standard.set(off, forKey: featureOffKey)
    }

    static func featureOff(in versionFile: Data) -> [String] {
        struct Switches: Decodable {
            let off: [String]?
        }
        return (try? JSONDecoder().decode(Switches.self, from: versionFile))?.off ?? []
    }

    // The `checks` object of a catalog-version.json as it came, if it has
    // one; never a reason to refuse the file.
    static func checks(in versionFile: Data) -> Data? {
        guard let object = try? JSONSerialization.jsonObject(with: versionFile) as? [String: Any],
              let checks = object["checks"] as? [String: Any]
        else { return nil }
        return try? JSONSerialization.data(withJSONObject: checks, options: [.sortedKeys])
    }

    // The `news` list of a catalog-version.json as it came (announcements,
    // read by Announcements), if it has one; never a reason to refuse it.
    static func news(in versionFile: Data) -> Data? {
        guard let object = try? JSONSerialization.jsonObject(with: versionFile) as? [String: Any],
              let news = object["news"] as? [Any]
        else { return nil }
        return try? JSONSerialization.data(withJSONObject: news, options: [.sortedKeys])
    }
}

// Fetches card data from earnrate.dev: the small version file, sent with
// the ETag of the last one so an unchanged check is a 304 with no body, and
// a release's catalog (its own address, cached for good on the site) only
// when it's newer. The requests carry nothing about the person: no cookies,
// no identifiers, nothing of the app's own beyond the ETag.
nonisolated struct CardDataFetcher {
    static let site = URL(string: "https://earnrate.dev")!

    enum Latest {
        case unchanged
        case version(CatalogVersion, etag: String?, checks: Data?, news: Data?, off: [String])
    }

    let base: URL

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieAcceptPolicy = .never
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 30
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }()

    func latest(etag: String?) async throws -> Latest {
        var request = URLRequest(url: base.appending(path: "app/catalog-version.json"))
        if let etag { request.setValue(etag, forHTTPHeaderField: "If-None-Match") }
        let (data, response) = try await Self.session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        if http.statusCode == 304 { return .unchanged }
        guard http.statusCode == 200 else { throw URLError(.badServerResponse) }
        let version = try JSONDecoder().decode(CatalogVersion.self, from: data)
        return .version(version, etag: http.value(forHTTPHeaderField: "ETag"), checks: CardData.checks(in: data), news: CardData.news(in: data), off: CardData.featureOff(in: data))
    }

    func catalog(_ version: String) async throws -> String {
        let (data, response) = try await Self.session.data(from: base.appending(path: "app/catalog/\(version).full.json"))
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw URLError(.badServerResponse)
        }
        return String(decoding: data, as: UTF8.self)
    }
}
