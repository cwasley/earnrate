#if DEBUG
import ActivityKit
import Foundation

nonisolated struct ShoppingAttributes: ActivityAttributes {
  let started: Date

  var deadline: Date { started.addingTimeInterval(3600) }

  enum ContentState: Codable, Hashable {
    case waiting
    case arrived(Int)
    case ended
  }

  func expiration(for arrival: Date) -> Date {
    let midnight = Calendar.current.dateInterval(of: .day, for: arrival)?.end ?? arrival
    return min(arrival.addingTimeInterval(600), deadline, midnight)
  }
}
#endif
