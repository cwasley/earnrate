import AppIntents
import SwiftUI
import WidgetKit

// Which everyday purchase a complication shows. The Watch's face editor
// offers one choice per everyday pick; the label is kept so a purchase with
// no pick today still says what it was set to.
struct EverydayPickIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Everyday pick"
    static let description = IntentDescription("The card to use for one everyday purchase.")

    @Parameter(title: "Purchase")
    var row: String?

    @Parameter(title: "Name")
    var label: String?

    init() {}

    init(row: String, label: String) {
        self.row = row
        self.label = label
    }

    // A row id that isn't an everyday row's is treated as none set.
    var chosen: String? {
        row.flatMap { WatchRoute.everyday($0) ? $0 : nil }
    }
}

struct EverydayEntry: TimelineEntry {
    let date: Date
    let face: WatchFace
    let configuration: EverydayPickIntent
}

struct EverydayProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> EverydayEntry {
        EverydayEntry(date: .now, face: .none, configuration: EverydayPickIntent())
    }

    func snapshot(for configuration: EverydayPickIntent, in context: Context) async -> EverydayEntry {
        EverydayEntry(date: .now, face: FaceTimeline.read(at: .now), configuration: configuration)
    }

    func timeline(for configuration: EverydayPickIntent, in context: Context) async -> Timeline<EverydayEntry> {
        let entries = FaceTimeline.entries(at: .now).map {
            EverydayEntry(date: $0.date, face: $0.face, configuration: configuration)
        }
        return Timeline(entries: entries, policy: .never)
    }

    // The Watch app asks for these again when the everyday rows change.
    func recommendations() -> [AppIntentRecommendation<EverydayPickIntent>] {
        let rows = FaceTimeline.read(at: .now).rows
        guard !rows.isEmpty else {
            return [AppIntentRecommendation(intent: EverydayPickIntent(), description: "Everyday pick")]
        }
        return rows.map {
            AppIntentRecommendation(intent: EverydayPickIntent(row: $0.id, label: $0.label), description: $0.label)
        }
    }
}

struct EverydayComplicationView: View {
    let entry: EverydayEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        let row = entry.configuration.chosen
        let label = row == nil ? nil : entry.configuration.label
        Group {
            if family == .accessoryCircular {
                EverydaySymbol(row: row ?? entry.face.row(nil)?.id, label: label ?? entry.face.row(nil)?.label)
            } else {
                EverydayRectangle(face: entry.face, row: row, label: label)
            }
        }
        .widgetURL(link(row ?? entry.face.row(nil)?.id))
    }

    // A row the Watch app checks again when it opens; with no row, the list.
    private func link(_ row: String?) -> URL? {
        row.map { WatchRoute.row($0).url }
    }
}

struct WatchGlance: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "WatchGlance", intent: EverydayPickIntent.self, provider: EverydayProvider()) { entry in
            EverydayComplicationView(entry: entry)
                .containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("Everyday pick")
        .description("The card to use for one everyday purchase.")
        .supportedFamilies([.accessoryRectangular, .accessoryCircular])
    }
}
