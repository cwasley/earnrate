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
    let face: WatchFace
}

struct GlanceProvider: TimelineProvider {
    func placeholder(in context: Context) -> GlanceEntry {
        GlanceEntry(date: .now, face: .none)
    }

    func getSnapshot(in context: Context, completion: @escaping (GlanceEntry) -> Void) {
        completion(GlanceEntry(date: .now, face: read(at: .now)))
    }

    // The picks until they expire, then a neutral entry: nothing runs in the
    // background to take them down. The zone is checked only here, so the
    // Watch app reloads this after a zone change and each snapshot.
    func getTimeline(in context: Context, completion: @escaping (Timeline<GlanceEntry>) -> Void) {
        let now = Date.now
        let face = read(at: now)
        var entries = [GlanceEntry(date: now, face: face)]
        if face != .none {
            let until = Date(timeIntervalSince1970: Double(face.until) / 1000)
            entries.append(GlanceEntry(date: until, face: .none))
        }
        completion(Timeline(entries: entries, policy: .never))
    }

    private func read(at now: Date) -> WatchFace {
        guard let url = SnapshotStore.faceFile() else { return .none }
        return SnapshotStore.readFace(url, now: now)
    }
}

struct GlanceView: View {
    let face: WatchFace

    var body: some View {
        VStack(alignment: .leading) {
            if let row = face.plain {
                Text(row.label)
                    .font(.headline)
                Group {
                    Text(row.name)
                    Text(row.rate)
                }
                .font(.caption)
                .privacySensitive()
            } else {
                Text("earnrate")
                    .font(.headline)
                Text(face.message)
                    .font(.caption)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct WatchGlance: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "WatchGlance", provider: GlanceProvider()) { entry in
            GlanceView(face: entry.face)
                .containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("earnrate")
        .supportedFamilies([.accessoryRectangular])
    }
}
