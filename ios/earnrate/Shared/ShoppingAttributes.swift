import ActivityKit
import Foundation

// The system shows all of this on the Lock Screen and on linked displays:
// the attributes hold only when the trip began, and a stop only the store
// and card by their public names, the card's drawing and one rule or
// limit, plus a random link the app made for that stop alone. Never an id,
// a place, an amount spent or anything else from the wallet.
nonisolated struct ShoppingAttributes: ActivityAttributes {
  let started: Date

  static let length: TimeInterval = 3600
  static let pickLength: TimeInterval = 600

  var deadline: Date { started.addingTimeInterval(Self.length) }

  struct Pick: Codable, Hashable {
    let store: String
    let name: String
    let art: CardArt
    let line: String
    let limit: String?

    // What VoiceOver reads, in the order it's drawn.
    var spoken: String {
      [store, name, line, limit].compactMap { $0 }.map(ShoppingAttributes.sentence).joined(separator: " ")
    }
  }

  enum ContentState: Codable, Hashable {
    case waiting
    // `link` opens this stop's store while it's the one showing
    // (`ShoppingSession.reopen`); it means nothing to anyone else.
    case arrived(Pick, link: String)
    case ended

    var pick: Pick? {
      if case .arrived(let pick, _) = self { return pick }
      return nil
    }
  }

  func expiration(for arrival: Date, calendar: Calendar = .current) -> Date {
    let midnight = calendar.dateInterval(of: .day, for: arrival)?.end ?? arrival
    return min(arrival.addingTimeInterval(Self.pickLength), deadline, midnight)
  }

  static func sentence(_ text: String) -> String {
    guard let last = text.last, !".!?".contains(last) else { return text }
    return text + "."
  }
}
