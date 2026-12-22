import Foundation
import Observation

@MainActor @Observable final class PreviewFeatures {
    enum Feature: String, CaseIterable {
        case lockScreen, watchHere, watchPurchases, nudgeUsed
        // `deals` off hides all of it and saves nothing, but deletes nothing.
        case deals, dealsChase, dealsUSBank, dealsAmex
    }

    static let on = true
    // Off in the app itself, whatever earnrate.dev's list says.
    private static let unbuilt: Set<Feature> = [.dealsAmex]
    private static let shared = PreviewFeatures()
    private var off: Set<Feature> = []

    static func on(_ feature: Feature) -> Bool {
        on && !unbuilt.contains(feature) && !shared.off.contains(feature)
    }

    @discardableResult
    static func use(_ keys: [String]) -> Bool {
        let off = Set(keys.compactMap(Feature.init(rawValue:)))
        guard off != shared.off else { return false }
        shared.off = off
        return true
    }

    #if EARNRATE_PREVIEW
    // Settings' last line. `yarn ios:archive` finds it in the binary to tell
    // a preview archive, so it stays over 15 bytes and only in this branch.
    static let label = "Preview build for TestFlight"
    #endif

    // Where an earlier TestFlight build saved its install's source; nothing
    // reads it, so launch clears it.
    static let retiredKey = "EarnratePreviewSource"

    static func forgetRetired(_ defaults: UserDefaults = .standard) {
        defaults.removeObject(forKey: retiredKey)
    }
}
