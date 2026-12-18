import ActivityKit
import Foundation

// The system shows all of this on the Lock Screen and on linked displays:
// the attributes hold only when the trip began, and a stop only the store
// and card by their public names, the card's drawing and one rule or
// limit. Never an id, a place, an amount spent or anything else from the
// wallet.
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
    case arrived(Pick)
    case ended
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
