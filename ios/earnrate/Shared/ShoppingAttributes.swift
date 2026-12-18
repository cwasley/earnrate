import ActivityKit
import Foundation

// Nothing here may name a place, a card or the person: the system shows it
// on the Lock Screen and on linked displays.
nonisolated struct ShoppingAttributes: ActivityAttributes {
  let started: Date

  static let length: TimeInterval = 3600
  static let pickLength: TimeInterval = 600

  var deadline: Date { started.addingTimeInterval(Self.length) }

  enum ContentState: Codable, Hashable {
    case waiting
    case arrived(Int)
    case ended
  }

  func expiration(for arrival: Date, calendar: Calendar = .current) -> Date {
    let midnight = calendar.dateInterval(of: .day, for: arrival)?.end ?? arrival
    return min(arrival.addingTimeInterval(Self.pickLength), deadline, midnight)
  }
}
