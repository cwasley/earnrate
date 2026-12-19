import Foundation

// Features still in preview (the Lock Screen pick, Here on a Watch, Watch
// purchases and a nudge's I used it): on in Debug builds and in preview
// archives (`yarn ios:archive --preview`, TestFlight internal testing only),
// off in every App Store archive. Fixed when the app is built, never at run
// time, so an App Store install can't turn them on.
nonisolated enum PreviewFeatures {
    #if DEBUG || EARNRATE_PREVIEW
    static let on = true
    #else
    static let on = false
    #endif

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
