import SwiftUI
import WidgetKit

@main
struct WatchBundle: WidgetBundle {
    var body: some Widget {
        WatchGlance()
    }
}

struct GlanceEntry: TimelineEntry {
    let date: Date
}

struct GlanceProvider: TimelineProvider {
    func placeholder(in context: Context) -> GlanceEntry {
        GlanceEntry(date: .now)
    }

    func getSnapshot(in context: Context, completion: @escaping (GlanceEntry) -> Void) {
        completion(GlanceEntry(date: .now))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<GlanceEntry>) -> Void) {
        completion(Timeline(entries: [GlanceEntry(date: .now)], policy: .never))
    }
}

struct WatchGlance: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "WatchGlance", provider: GlanceProvider()) { _ in
            VStack(alignment: .leading) {
                Text("earnrate")
                    .font(.headline)
                Text("Card picks soon")
                    .font(.caption)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("earnrate")
        .supportedFamilies([.accessoryRectangular])
    }
}
