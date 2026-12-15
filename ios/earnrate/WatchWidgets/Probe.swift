import SwiftUI
import WidgetKit

struct ProbeEntry: TimelineEntry {
  let date = Date()
  let message: String
}

struct ProbeProvider: TimelineProvider {
  func placeholder(in context: Context) -> ProbeEntry {
    ProbeEntry(message: "earnrate")
  }

  func getSnapshot(in context: Context, completion: @escaping (ProbeEntry) -> Void) {
    completion(readProbe())
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<ProbeEntry>) -> Void) {
    completion(Timeline(entries: [readProbe()], policy: .never))
  }

  private func readProbe() -> ProbeEntry {
    let defaults = UserDefaults(suiteName: "group.dev.earnrate.app.watch")
    return ProbeEntry(message: defaults?.string(forKey: "probe") ?? "Open earnrate")
  }
}

@main
struct ProbeWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "Probe", provider: ProbeProvider()) { entry in
      Text(entry.message)
        .containerBackground(.clear, for: .widget)
    }
    .configurationDisplayName("earnrate")
    .supportedFamilies([.accessoryRectangular])
  }
}
