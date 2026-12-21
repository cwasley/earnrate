import ActivityKit
import Foundation

// The system shows all of this on the Lock Screen and on linked displays:
// Keep location, spending and wallet IDs out of ActivityKit. The stop's
// random link is only usable in the app while that stop is showing.
nonisolated struct ShoppingAttributes: ActivityAttributes {
  let started: Date
  private let ends: Date?

  static let pickLength: TimeInterval = 600

  init(started: Date, deadline: Date? = nil) {
    self.started = started
    ends = deadline
  }

  // Activities started by older builds encode only their start.
  var deadline: Date { ends ?? started.addingTimeInterval(3600) }

  struct Pick: Codable, Hashable {
    let store: String
    let name: String
    let art: CardArt
    let line: String
    let limit: String?

    var withoutLimit: Self { Self(store: store, name: name, art: art, line: line, limit: nil) }

    // What VoiceOver reads, in the order it's drawn.
    var spoken: String {
      [store, name, line, limit].compactMap { $0 }.map(ShoppingAttributes.sentence).joined(separator: " ")
    }
  }

  enum ContentState: Codable, Hashable {
    case waiting
    case timeOnly
    // `link` opens this stop's store while it's the one showing
    // (`ShoppingSession.reopen`); it means nothing to anyone else.
    case arrived(Pick, link: String, second: Pick? = nil, more: Int? = nil)
    case ended

    var pick: Pick? {
      if case .arrived(let pick, _, _, _) = self { return pick }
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
