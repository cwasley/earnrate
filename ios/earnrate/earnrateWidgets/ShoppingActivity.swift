#if DEBUG
import ActivityKit
import SwiftUI
import WidgetKit

// The shopping trip on the Lock Screen, in StandBy, in the Dynamic Island
// and, through the phone, on a paired Watch's Smart Stack and in CarPlay
// (`.small`). The layouts are in Shared/ShoppingViews.swift, which the
// app's Debug builds also draw.
struct ShoppingActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: ShoppingAttributes.self) { context in
            ShoppingContent(context: context)
                .activityBackgroundTint(Color.surface.opacity(0.94))
                .activitySystemActionForegroundColor(Color("AccentColor"))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) {
                    ShoppingFaceReader(context: context) { ShoppingLockView(face: $0, island: true) }
                }
            } compactLeading: {
                Image(systemName: "bag.fill")
                    .foregroundStyle(Color("AccentColor"))
                    .accessibilityHidden(true)
            } compactTrailing: {
                ShoppingFaceReader(context: context) { ShoppingGlyph(face: $0) }
            } minimal: {
                ShoppingFaceReader(context: context) { ShoppingGlyph(face: $0) }
            }
            .keylineTint(Color("AccentColor"))
        }
        .supplementalActivityFamilies([.small])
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
#endif
