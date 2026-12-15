#if DEBUG
import ActivityKit
import SwiftUI
import WidgetKit

struct ShoppingActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: ShoppingAttributes.self) { context in
      ProbeMarker(context: context)
        .padding()
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.center) {
          ProbeMarker(context: context)
        }
      } compactLeading: {
        Image(systemName: "clock").accessibilityHidden(true)
      } compactTrailing: {
        ProbeMarker(context: context, compact: true)
      } minimal: {
        ProbeMarker(context: context, compact: true)
      }
    }
  }
}

private struct ProbeMarker: View {
  @Environment(\.redactionReasons) private var redaction
  let context: ActivityViewContext<ShoppingAttributes>
  var compact = false

  var body: some View {
    if context.isStale || !redaction.isEmpty || context.state == .ended {
      Image(systemName: "circle").accessibilityLabel("Test")
    } else {
      Group {
        switch context.state {
        case .waiting:
          if compact {
            Image(systemName: "hourglass").accessibilityLabel("Waiting")
          } else {
            Text("Waiting")
          }
        case .arrived(let count):
          if compact {
            Text("\(count)").accessibilityLabel("Update \(count)")
          } else {
            Text("Update \(count)")
          }
        case .ended:
          EmptyView()
        }
      }
      .privacySensitive()
    }
  }
}
#endif
