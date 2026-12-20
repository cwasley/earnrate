#if DEBUG
import ActivityKit
import SwiftUI
import WidgetKit

// Xcode's canvas for the trip's layouts, from the same fixtures as the
// Debug states (`-EarnrateOpen widgets:shopping`). Stale and hidden views
// are the system's to set, so those are in the app's Debug states only.
private let trip = ShoppingAttributes(started: Date(timeIntervalSince1970: 1_797_400_800))

#Preview("Lock Screen", as: .content, using: trip) {
    ShoppingActivity()
} contentStates: {
    ShoppingAttributes.ContentState.waiting
    ShoppingAttributes.ContentState.arrived(.credit, link: ShoppingFixture.link)
    ShoppingAttributes.ContentState.arrived(.cap, link: ShoppingFixture.link)
    ShoppingAttributes.ContentState.arrived(.rate, link: ShoppingFixture.link)
    ShoppingAttributes.ContentState.ended
}

#Preview("Island expanded", as: .dynamicIsland(.expanded), using: trip) {
    ShoppingActivity()
} contentStates: {
    ShoppingAttributes.ContentState.waiting
    ShoppingAttributes.ContentState.arrived(.credit, link: ShoppingFixture.link)
    ShoppingAttributes.ContentState.arrived(.cap, link: ShoppingFixture.link)
}

#Preview("Island compact", as: .dynamicIsland(.compact), using: trip) {
    ShoppingActivity()
} contentStates: {
    ShoppingAttributes.ContentState.waiting
    ShoppingAttributes.ContentState.arrived(.rate, link: ShoppingFixture.link)
}

#Preview("Island minimal", as: .dynamicIsland(.minimal), using: trip) {
    ShoppingActivity()
} contentStates: {
    ShoppingAttributes.ContentState.waiting
    ShoppingAttributes.ContentState.arrived(.rate, link: ShoppingFixture.link)
}
#endif
