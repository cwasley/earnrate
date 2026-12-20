import SwiftUI
import WidgetKit

struct BonusProvider: TimelineProvider {
    func placeholder(in context: Context) -> FaceEntry {
        FaceEntry(date: .now, face: .none)
    }

    func getSnapshot(in context: Context, completion: @escaping (FaceEntry) -> Void) {
        completion(FaceEntry(date: .now, face: FaceTimeline.read(at: .now)))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<FaceEntry>) -> Void) {
        completion(Timeline(entries: FaceTimeline.entries(at: .now), policy: .never))
    }
}

// A tap opens every tracked bonus.
struct BonusRingWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "WatchBonus", provider: BonusProvider()) { entry in
            BonusRing(bonus: entry.face.bonus)
                .widgetURL(WatchRoute.bonuses.url)
                .containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("Bonus progress")
        .description("Spending toward your first tracked welcome bonus.")
        .supportedFamilies([.accessoryCircular])
    }
}
