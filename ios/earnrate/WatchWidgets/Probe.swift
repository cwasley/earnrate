import SwiftUI
import WidgetKit

struct ProbeEntry: TimelineEntry {
  let date = Date()
  let message: String
  var revision: Int64?
}

struct ProbeProvider: TimelineProvider {
  func placeholder(in context: Context) -> ProbeEntry {
    ProbeEntry(message: "earnrate")
  }

  func getSnapshot(in context: Context, completion: @escaping (ProbeEntry) -> Void) {
    completion(readProbe())
  }

  func relevance() async -> WidgetRelevance<Void> {
    await PlaceProbe.read("relevance")
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<ProbeEntry>) -> Void) {
    Task { @MainActor in _ = PlaceProbe.read("places") }
    let entry = readProbe()
    if let revision = entry.revision {
      let proof = "timeline r\(revision) at=\(ProbePacket.now) \(entry.message)"
      NSLog("watchProbe %@", proof)
      do {
        try Data(proof.utf8).write(to: ProbePacket.file("timeline.txt"), options: .atomic)
      } catch {
        NSLog("watchProbe proof failed %@", String(describing: error))
      }
    }
    completion(Timeline(entries: [entry], policy: .never))
  }

  private func readProbe() -> ProbeEntry {
    do {
      let packet = try ProbePacket.cached()
      let row = try ProbeTable.decode(packet.data)
      return ProbeEntry(message: row.line, revision: packet.revision)
    } catch {
      NSLog("watchProbe widget read %@", String(describing: error))
      return ProbeEntry(message: "Open earnrate")
    }
  }
}

@main
struct ProbeWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "Probe", provider: ProbeProvider()) { entry in
      VStack(alignment: .leading) {
        Text(entry.message).lineLimit(2).minimumScaleFactor(0.7)
        if let revision = entry.revision {
          Text("r" + String(revision)).font(.caption2)
        }
      }
      .containerBackground(.clear, for: .widget)
    }
    .configurationDisplayName("earnrate")
    .supportedFamilies([.accessoryRectangular])
  }
}
