import Foundation

// The monthly nudge to share the banks' pages again.
enum DealsReminder {
    // After every change to the deals, the switches or Remind me, and each
    // time the app opens. `deals` is nil when there's nothing to remind of:
    // Deals is off, or its file can't be used.
    static func plan(on: Bool, deals: DealsScreen?) async {}
}
