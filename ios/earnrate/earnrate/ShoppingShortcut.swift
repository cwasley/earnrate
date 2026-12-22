import UIKit

// "Start shopping in earnrate" from Siri or Shortcuts: Card for here, then
// its Start shopping button.
enum ShoppingShortcut {
    static func start() async -> String {
        let model = AppModel.shared
        let nudges = StoreNudges.shared
        model.go(.here)
        // Until the wallet is read, everyone looks like they have no cards.
        guard await model.opened() else {
            nudges.shortcutFailed()
            return ShoppingCopy.notStarted
        }
        guard PreviewFeatures.on(.lockScreen) else { return ShoppingReply.unavailable }
        await nudges.refreshAccess()
        ShoppingSession.shared.reconcile()
        if let reply = ShoppingReply.before(ShoppingPanel.current(model)) { return reply }
        // Its own task: Siri giving up on the intent would cancel the waits
        // for a location answer.
        let starting = Task { await nudges.startFromShortcut(length: .saved) }
        // iOS may ask for location now, and Siri stays over the question
        // until the intent is done.
        guard nudges.access == .always else { return ShoppingReply.needsAlways }
        let result = await starting.value
        return ShoppingReply.after(result, until: ShoppingSession.shared.trip?.deadline)
    }

    static func end() async -> String {
        AppModel.shared.go(.here)
        await StoreNudges.shared.refreshAccess()
        guard ShoppingSession.shared.reconcile() else { return ShoppingReply.notShopping }
        StoreNudges.shared.endTrip()
        return ShoppingReply.ended
    }
}

// What Siri says. App Store processing refuses "Apple" in what it reads.
enum ShoppingReply {
    static let needsAlways = "Shopping needs Always location."
    static let needsCards = "Add your cards to start shopping."
    static let needsActivities = "Turn on Live Activities to start shopping."
    static let unavailable = "Shopping isn’t available right now."
    static let notShopping = "You’re not shopping."
    static let ended = "Shopping ended."

    // Nil when the Start shopping button is there to tap.
    static func before(_ panel: ShoppingPanel) -> String? {
        switch panel {
        case .running(let deadline, _): "Already shopping until \(deadline.formatted(date: .omitted, time: .shortened))."
        case .needsCards: needsCards
        case .needsStores(let again): again ? ShoppingCopy.readdStores : ShoppingCopy.needsStores
        case .needsPrecise: ShoppingCopy.precise
        case .needsActivities: needsActivities
        case .ready: nil
        }
    }

    static func after(_ result: StoreNudges.TripStart, until deadline: Date?) -> String {
        switch result {
        case .started: deadline.map { "\(ShoppingCopy.until($0))." } ?? ShoppingCopy.notStarted
        case .needsAlways: needsAlways
        case .needsPrecise: ShoppingCopy.precise
        case .needsActivities: needsActivities
        case .needsCards: needsCards
        case .needsStores: ShoppingCopy.needsStores
        case .failed: ShoppingCopy.notStarted
        }
    }
}
