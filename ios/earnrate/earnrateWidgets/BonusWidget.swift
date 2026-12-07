import SwiftUI
import WidgetKit

// Progress toward each tracked welcome bonus. Like the cheat sheet, it
// reads only what the app last wrote (SharedBonuses): an entry for each
// morning the engine worked out, so days left count down on their own.

struct BonusEntry: TimelineEntry {
    let date: Date
    let title: String
    let bonuses: [BonusSnapshot.Bonus]
    let empty: WidgetSnapshot.Empty?
    var sample = false
}

enum BonusTimeline {
    // An entry now and one each morning still to come; read again the day
    // after the last, in case the app hasn't been opened since.
    static func entries(now: Date = .now) -> ([BonusEntry], TimelineReloadPolicy) {
        guard let snapshot = SharedBonuses.read() else {
            return ([BonusEntry(date: now, title: "Welcome bonus", bonuses: [], empty: nil)], .never)
        }
        let today = Day.text(now)
        var entries = [BonusEntry(date: now, title: snapshot.title, bonuses: snapshot.bonuses(on: today), empty: snapshot.empty)]
        for morning in snapshot.days where morning.day > today {
            if let starts = Day.date(morning.day) {
                entries.append(BonusEntry(date: starts, title: snapshot.title, bonuses: morning.bonuses, empty: snapshot.empty))
            }
        }
        let after = snapshot.days.last.flatMap { Day.date($0.day) }
            .flatMap { Calendar.current.date(byAdding: .day, value: 1, to: $0) }
        return (entries, after.map { .after($0) } ?? .never)
    }
}

struct BonusProvider: TimelineProvider {
    func placeholder(in context: Context) -> BonusEntry {
        BonusEntry(date: .now, title: "Welcome bonus", bonuses: [.sample], empty: nil, sample: true)
    }

    // The gallery shows the placeholder until a bonus is tracked, so it
    // never presents the empty state as what the widget looks like.
    func getSnapshot(in context: Context, completion: @escaping (BonusEntry) -> Void) {
        let entry = BonusTimeline.entries().0.first
        if context.isPreview, entry?.bonuses.isEmpty ?? true {
            completion(placeholder(in: context))
        } else {
            completion(entry ?? placeholder(in: context))
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<BonusEntry>) -> Void) {
        let (entries, policy) = BonusTimeline.entries()
        completion(Timeline(entries: entries, policy: policy))
    }
}

struct BonusWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "WelcomeBonus", provider: BonusProvider()) { entry in
            BonusFamilyReader { family in
                BonusWidgetView(title: entry.title, bonuses: entry.bonuses, empty: entry.empty, family: family)
                    .redacted(reason: entry.sample ? .placeholder : [])
            }
        }
        .configurationDisplayName("Welcome bonus")
        .description("Spending toward each welcome bonus you track.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}

// The Home Screen widgets sit on the app's surface color; the Lock Screen's
// on nothing.
private struct BonusFamilyReader<Content: View>: View {
    @Environment(\.widgetFamily) private var family
    @ViewBuilder let content: (WidgetFamily) -> Content

    var body: some View {
        switch family {
        case .accessoryRectangular, .accessoryInline:
            content(family).containerBackground(.clear, for: .widget)
        default:
            content(family).containerBackground(Color.surface, for: .widget)
        }
    }
}
