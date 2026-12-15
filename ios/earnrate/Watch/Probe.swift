import SwiftUI
import UserNotifications
import WatchConnectivity
import WidgetKit

@MainActor
@Observable
final class ProbeReceiver: NSObject, WCSessionDelegate, UNUserNotificationCenterDelegate {
  var line = "Waiting for phone"
  var status = "Activating"
  var stats = ""

  override init() {
    super.init()
    UNUserNotificationCenter.current().delegate = self
    let args = ProcessInfo.processInfo.arguments
    let enabled = args.contains("-probeNudgesOn") && !args.contains("-probeNudgesOff")
    do {
      try Data((enabled ? "on" : "off").utf8).write(to: ProbePacket.file("nudges.txt"), options: .atomic)
      NSLog("watchProbe nudges=\(enabled)")
      WidgetCenter.shared.invalidateRelevance(ofKind: "Probe")
      WidgetCenter.shared.reloadAllTimelines()
    } catch {
      NSLog("watchProbe nudges failed %@", String(describing: error))
    }
    do {
      let packet = try ProbePacket.cached()
      line = try ProbeTable.decode(packet.data).line
      stats = "Cached r\(packet.revision) · \(packet.data.count) B"
    } catch {
      NSLog("watchProbe cache %@", String(describing: error))
    }
    guard WCSession.isSupported() else {
      status = "Unsupported"
      return
    }
    WCSession.default.delegate = self
    WCSession.default.activate()
  }

  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
    guard response.notification.request.content.categoryIdentifier == "watchProbe" else { return }
    NSLog("watchProbe watch action=%@", response.actionIdentifier)
  }

  nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
    let message = "state=\(state.rawValue) " + (error?.localizedDescription ?? "")
    NSLog("watchProbe watch %@", message)
    let replay = state == .activated ? session.receivedApplicationContext["probe"] as? Data : nil
    Task { @MainActor in
      self.status = message
      if let replay { self.receive(replay, source: "replay") }
    }
  }

  nonisolated func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
    guard let data = context["probe"] as? Data else { return }
    Task { @MainActor in self.receive(data, source: "delivery") }
  }

  private func receive(_ encoded: Data, source: String) {
    do {
      let packet = try PropertyListDecoder().decode(ProbePacket.self, from: encoded)
      let row = try ProbeTable.decode(packet.data)
      if let cached = try? ProbePacket.cached(), cached.revision >= packet.revision {
        NSLog("watchProbe \(source) skipped \(packet.stats(encoded.count))")
        return
      }
      try encoded.write(to: ProbePacket.file(), options: .atomic)
      line = row.line
      stats = "\(source) \(packet.stats(encoded.count))"
      NSLog("watchProbe %@", stats)
      WidgetCenter.shared.reloadAllTimelines()
    } catch {
      status = String(describing: error)
      NSLog("watchProbe \(source) failed bytes=\(encoded.count) %@", status)
    }
  }
}

@main
struct WatchProbeApp: App {
  @State private var receiver = ProbeReceiver()

  var body: some Scene {
    WindowGroup {
      ScrollView {
        VStack(alignment: .leading) {
          Text(receiver.line).font(.headline)
          Text(receiver.stats).font(.caption2)
          Text(receiver.status).font(.caption2)
        }
      }
    }
  }
}
