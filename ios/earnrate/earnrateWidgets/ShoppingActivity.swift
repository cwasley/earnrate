import ActivityKit
import SwiftUI
import WidgetKit

// The shopping trip on the Lock Screen, in StandBy, in the Dynamic Island
// and, through the phone, on a paired Watch's Smart Stack and in CarPlay
// (`.small`). The layouts are in Shared/ShoppingViews.swift, which the
// app's Debug builds also draw. Registered in every build: it shows only a
// trip the app starts, and the app starts one only where previews are on
// (`PreviewFeatures.on(.lockScreen)`).
struct ShoppingActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: ShoppingAttributes.self) { context in
            ShoppingContent(context: context)
                .widgetURL(link(context))
                .activityBackgroundTint(Color.surface.opacity(0.94))
                .activitySystemActionForegroundColor(Color("AccentColor"))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) {
                    ShoppingFaceReader(context: context) { ShoppingLockView(face: $0, island: true, height: ShoppingLockView.islandHeight) }
                }
            } compactLeading: {
                Image(systemName: "bag.fill")
                    .font(ShoppingGlyph.islandFont)
                    .foregroundStyle(Color("AccentColor"))
                    .accessibilityHidden(true)
            } compactTrailing: {
                ShoppingFaceReader(context: context) { ShoppingGlyph(face: $0).font(ShoppingGlyph.islandFont) }
            } minimal: {
                ShoppingFaceReader(context: context) { ShoppingGlyph(face: $0).font(ShoppingGlyph.islandFont) }
            }
            .widgetURL(link(context))
            .keylineTint(Color("AccentColor"))
        }
        .supplementalActivityFamilies([.small])
    }

    // A hidden pick opens its store as a shown one does, so the link
    // doesn't depend on what the system hides.
    private func link(_ context: ActivityViewContext<ShoppingAttributes>) -> URL? {
        ShoppingFace(context.state, deadline: context.attributes.deadline, stale: context.isStale, redacted: false).link(context.state)
    }
}

private struct ShoppingContent: View {
    @Environment(\.activityFamily) private var family
    let context: ActivityViewContext<ShoppingAttributes>

    var body: some View {
        ShoppingFaceReader(context: context) { face in
            switch family {
            case .small: ShoppingSmallView(face: face).padding(10)
            default: ShoppingLockView(face: face, height: ShoppingLockView.lockHeight).padding(ShoppingLockView.lockPadding)
            }
        }
    }
}

// What the context lets a layout show: nothing of a pick once it's past
// its time or the system hides the view.
private struct ShoppingFaceReader<Content: View>: View {
    @Environment(\.redactionReasons) private var redaction
    let context: ActivityViewContext<ShoppingAttributes>
    @ViewBuilder let content: (ShoppingFace) -> Content

    var body: some View {
        content(ShoppingFace(context.state, deadline: context.attributes.deadline, stale: context.isStale, redacted: !redaction.isEmpty))
    }
}
