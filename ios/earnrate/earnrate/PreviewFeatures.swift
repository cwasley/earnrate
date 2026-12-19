import Foundation
import StoreKit

// Features still in preview (the Lock Screen pick, Here on a Watch, Watch
// purchases and a nudge's I used it): on in Debug builds and TestFlight
// installs, off in the same binary from the App Store. Where this install
// came from is AppTransaction's environment, saved per build so a launch
// never waits for it; unknown reads as off.
nonisolated enum PreviewFeatures {
    enum Source: String {
        case production, sandbox, xcode
    }

    static let key = "EarnratePreviewSource"

    #if DEBUG
    static let debug = true
    #else
    static let debug = false
    #endif

    static var on: Bool { on(debug: debug, source: saved()) }

    static func on(debug: Bool, source: Source?) -> Bool {
        debug || source == .sandbox || source == .xcode
    }

    // The source saved by this build; one another build saved is unknown.
    static func saved(_ defaults: UserDefaults = .standard, build: String = build) -> Source? {
        guard let value = defaults.string(forKey: key) else { return nil }
        let parts = value.split(separator: " ", maxSplits: 1).map(String.init)
        guard parts.count == 2, parts[0] == build else { return nil }
        return Source(rawValue: parts[1])
    }

    static func save(_ source: Source, _ defaults: UserDefaults = .standard, build: String = build) {
        defaults.set("\(build) \(source.rawValue)", forKey: key)
    }

    static var build: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
    }

    static func source(_ environment: AppStore.Environment) -> Source? {
        if environment == .production { return .production }
        if environment == .sandbox { return .sandbox }
        if environment == .xcode { return .xcode }
        return nil
    }

    // Asks StoreKit where this install came from and saves it; true when
    // that changed whether previews are on. A failed ask keeps what's saved.
    @discardableResult
    static func resolve() async -> Bool {
        let before = on
        guard let result = try? await AppTransaction.shared else { return false }
        let environment = switch result {
        case .verified(let transaction), .unverified(let transaction, _): transaction.environment
        }
        guard let source = source(environment) else { return false }
        save(source)
        return on != before
    }
}
