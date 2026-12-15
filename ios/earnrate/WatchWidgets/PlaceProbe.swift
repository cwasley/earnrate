import CoreLocation
import MapKit
import RelevanceKit
import WidgetKit

enum PlaceProbe {
  @MainActor
  static func read(_ source: String) -> WidgetRelevance<Void> {
    let enabled = (try? String(contentsOf: ProbePacket.file("nudges.txt"), encoding: .utf8)) == "on"
    let status = CLLocationManager().authorizationStatus
    let categories: [(String, MKPointOfInterestCategory)] = [
      ("grocery", .foodMarket),
      ("fuel", .gasStation),
      ("dining", .restaurant)
    ]
    var results = ["\(source) at=\(ProbePacket.now) nudges=\(enabled) authorization=\(status.rawValue)"]
    var attributes: [WidgetRelevanceAttribute<Void>] = []
    for (label, category) in categories {
      let context = RelevantContext.location(category: category)
      results.append("\(label)=\(context == nil ? "unsupported" : "supported")")
      if enabled, let context {
        attributes.append(WidgetRelevanceAttribute(context: context))
      }
    }
    results.append("attributes=\(attributes.count)")
    let proof = results.joined(separator: " ")
    NSLog("watchProbe %@", proof)
    do {
      try Data(proof.utf8).write(to: ProbePacket.file(source + ".txt"), options: .atomic)
    } catch {
      NSLog("watchProbe place proof failed %@", String(describing: error))
    }
    return WidgetRelevance(attributes)
  }
}
