import AppIntents
import SwiftUI
import WidgetKit

// Card for here in Control Center, on the Lock Screen or on the Action
// button: one press opens the app and starts looking up the store.
struct CardForHereControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "CardForHere") {
            ControlWidgetButton(action: CardForHereIntent()) {
                Label("Card for Here", systemImage: "location.fill")
            }
        }
        .displayName("Card for Here")
        .description("Finds the store you're in and the card to use there.")
    }
}

// The extension never runs the intent: it opens the app, which does.
enum HereOpener {
    static func open() async {}
}
