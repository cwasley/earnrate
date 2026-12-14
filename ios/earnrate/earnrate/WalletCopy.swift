import Foundation

// The wallet's copy in the person's own iCloud key-value store: the engine's
// `walletCopy` says what to write after a save, `restoreOffer` and
// `applyRestore` bring it back after a reinstall. iCloud keeps it for the
// person's Apple ID; earnrate never sees it. With no iCloud account, or
// iCloud off for the app, the store reads nothing and keeps what's written
// on the phone, so the app works as it would without it.
enum WalletCopy {
    private static let key = "wallet"
    private static let offKey = "walletCopyOff"
    private static let settledKey = "walletCopySettled"
    private static let wroteKey = "walletCopyWrote"

    private static var store: NSUbiquitousKeyValueStore { .default }

    // Debug builds never touch iCloud unless `-EarnrateICloudCopy YES`, so a
    // simulator's test wallets never reach anyone's iCloud.
    static var allowed: Bool {
        #if DEBUG
        UserDefaults.standard.bool(forKey: "EarnrateICloudCopy")
        #else
        true
        #endif
    }

    // The switch in Wallet settings: on unless turned off.
    static var on: Bool { !UserDefaults.standard.bool(forKey: offKey) }

    static var active: Bool { allowed && on }

    // Until this install has settled with iCloud's copy (its offer answered,
    // or nothing in it to bring back, or none come in a day) it writes none:
    // a copy iCloud hasn't delivered yet would be written over.
    static var settled: Bool {
        get { UserDefaults.standard.bool(forKey: settledKey) }
        set { UserDefaults.standard.set(newValue, forKey: settledKey) }
    }

    // The engine's key for what this phone last wrote (or found already
    // there, or left there with Start fresh or Keep this phone's cards). A
    // launch writes only when the phone's contents no longer match it, so
    // opening one phone never writes over another phone's saves.
    static var wrote: String? {
        get { UserDefaults.standard.string(forKey: wroteKey) }
        set { UserDefaults.standard.set(newValue, forKey: wroteKey) }
    }

    // On an app's first launch with the copy: one that already had a wallet
    // or had been opened before (an update) has nothing to restore.
    static func noteInstall(existing: Bool) {
        guard UserDefaults.standard.object(forKey: settledKey) == nil else { return }
        settled = existing
    }

    static func setOn(_ next: Bool) {
        UserDefaults.standard.set(!next, forKey: offKey)
        guard !next else { return }
        wrote = nil
        if allowed { store.removeObject(forKey: key) }
    }

    // Asks iCloud for anything newer; returns at once.
    static func start() {
        guard active else { return }
        store.synchronize()
    }

    static func read() -> String? {
        guard active else { return nil }
        return store.string(forKey: key)
    }

    static func write(_ text: String) {
        guard active else { return }
        store.set(text, forKey: key)
    }
}
