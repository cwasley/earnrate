import SwiftUI
import WidgetKit

@main
struct WatchProbeApp: App {
  var body: some Scene {
    WindowGroup {
      Text("earnrate")
        .task {
          UserDefaults(suiteName: "group.dev.earnrate.app.watch")?.set("Watch connected", forKey: "probe")
          WidgetCenter.shared.reloadAllTimelines()
        }
    }
  }
}
