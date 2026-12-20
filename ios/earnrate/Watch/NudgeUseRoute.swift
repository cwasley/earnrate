import Foundation

// Where a nudge's I used it goes on this Watch: Amount for the Here row
// the phone sent for the same store and card, when this Watch can record
// and the row still stands; otherwise the phone, for an amount there. A
// Here whose store can't be confirmed as the nudge's goes to the phone too.
// Never sends.
nonisolated enum NudgeUseRoute: Equatable {
    case amount(key: String, token: String, delivery: String)
    case phone(delivery: String)

    static func of(_ asked: NudgeUse.Asked, screen: WatchScreen?, recording: Bool, paired: Bool) -> NudgeUseRoute {
        guard recording, paired, let screen, screen.message == nil, let here = screen.here,
              let record = here.record, record.cardId == asked.cardId,
              let store = asked.store, screen.hereStore == store
        else { return .phone(delivery: asked.delivery) }
        return .amount(key: here.key, token: record.token, delivery: asked.delivery)
    }
}

extension NudgeUseRoute {
    static let onPhone = "Finish on iPhone"
}
