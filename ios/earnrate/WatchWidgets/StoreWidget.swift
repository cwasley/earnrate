import AppIntents
import MapKit
import RelevanceKit
import SwiftUI
import WidgetKit

// Which pick a Smart Stack card shows: a kind of place's row id, or Here.
// The system makes these from `StackProvider.relevance()`; nobody sets one.
struct StackPlaceIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Pick nearby"
    static let description = IntentDescription("The card to use at a kind of place you're near.")

    @Parameter(title: "Place")
    var place: String?

    init() {}

    init(place: String) {
        self.place = place
    }
}

struct StackEntry: RelevanceEntry {
    let face: WatchFace
    let place: WatchFace.Place?
}

// Suggested only, never placed on a face: the system shows a card while its
// relevance holds. Near one of a kind of place's Apple Maps kinds, which
// needs no store nudges and names no chain; or Here's store for what's left
// of its five minutes. `WatchFace.stack` says which, and when nothing is.
struct StackProvider: RelevanceEntriesProvider {
    func relevance() async -> WidgetRelevance<StackPlaceIntent> {
        let now = Date.now
        let stack = FaceTimeline.read(at: now).stack(at: now)
        var attributes: [WidgetRelevanceAttribute<StackPlaceIntent>] = []
        if let here = stack.here {
            attributes.append(WidgetRelevanceAttribute(
                configuration: StackPlaceIntent(place: WatchFace.Place.hereId),
                context: .date(interval: here, kind: .default)
            ))
        }
        for kind in stack.kinds {
            // A kind the system can't suggest by comes back nil.
            for poi in kind.poi {
                guard let context = RelevantContext.location(category: MKPointOfInterestCategory(rawValue: poi)) else {
                    continue
                }
                attributes.append(WidgetRelevanceAttribute(configuration: StackPlaceIntent(place: kind.id), context: context))
            }
        }
        return WidgetRelevance(attributes)
    }

    // Read again when shown: a pick that's gone since shows the face's message.
    func entry(configuration: StackPlaceIntent, context: Context) async throws -> StackEntry {
        let now = Date.now
        let face = FaceTimeline.read(at: now)
        return StackEntry(face: face, place: configuration.place.flatMap { face.place($0, at: now) })
    }

    func placeholder(context: Context) -> StackEntry {
        StackEntry(face: .none, place: nil)
    }
}

struct StackWidget: Widget {
    var body: some WidgetConfiguration {
        RelevanceConfiguration(kind: WatchStack.kind, provider: StackProvider()) { entry in
            StackCard(face: entry.face, place: entry.place)
                .widgetURL(Self.link(entry.place))
                .containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("Pick nearby")
        .description("The card to use at a kind of place you're near.")
    }

    // Here or the kind's row, which the Watch app checks again when it opens.
    static func link(_ place: WatchFace.Place?) -> URL? {
        guard let place else { return nil }
        return (place.here ? WatchRoute.here : WatchRoute.place(place.id)).url
    }
}
