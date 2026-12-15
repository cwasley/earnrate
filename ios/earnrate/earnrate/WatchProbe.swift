import UserNotifications
import WatchConnectivity

@MainActor
final class WatchProbe: NSObject, WCSessionDelegate {
  static let shared = WatchProbe()
  private var pending: ProbePacket?

  func offer(_ data: Data) {
    guard WCSession.isSupported() else {
      NSLog("watchProbe unsupported")
      return
    }
    pending = ProbePacket(data)
    let session = WCSession.default
    session.delegate = self
    if session.activationState == .activated {
      send()
    } else {
      NSLog("watchProbe activating state=\(session.activationState.rawValue) json=\(data.count)")
      session.activate()
    }
  }

  private func send() {
    let session = WCSession.default
    guard session.activationState == .activated, let packet = pending else { return }
    var bytes = 0
    do {
      let encoded = try PropertyListEncoder().encode(packet)
      bytes = encoded.count
      try session.updateApplicationContext(["probe": encoded])
      pending = nil
      NSLog("watchProbe submitted \(packet.stats(bytes)) paired=\(session.isPaired) installed=\(session.isWatchAppInstalled)")
    } catch {
      NSLog("watchProbe submission failed \(packet.stats(bytes)) %@", String(describing: error))
    }
  }

  nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
    NSLog("watchProbe phone state=\(state.rawValue) %@", String(describing: error))
    if state == .activated { Task { @MainActor in self.send() } }
  }

  nonisolated func sessionWatchStateDidChange(_ session: WCSession) {
    Task { @MainActor in self.send() }
  }

  nonisolated func sessionDidBecomeInactive(_ session: WCSession) {
    NSLog("watchProbe phone inactive")
  }

  nonisolated func sessionDidDeactivate(_ session: WCSession) {
    session.activate()
  }
}

extension WatchProbe {
  static var category: UNNotificationCategory {
    UNNotificationCategory(identifier: "watchProbe", actions: [
      UNNotificationAction(identifier: "probeForeground", title: "I used it (foreground)", options: [.foreground]),
      UNNotificationAction(identifier: "probeBackground", title: "I used it (background)", options: [])
    ], intentIdentifiers: [])
  }

  static func scheduleNotification() async {
    let center = UNUserNotificationCenter.current()
    do {
      guard try await center.requestAuthorization(options: [.alert, .sound]) else {
        NSLog("watchProbe phone notifications denied")
        return
      }
      let categories = await center.notificationCategories()
      center.setNotificationCategories(categories.union([category]))
      let content = UNMutableNotificationContent()
      content.title = "earnrate test"
      content.body = "Synthetic routing test. Neither action records a purchase."
      content.categoryIdentifier = category.identifier
      content.sound = .default
      let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 30, repeats: false)
      try await center.add(UNNotificationRequest(identifier: "watchProbe", content: content, trigger: trigger))
      NSLog("watchProbe phone notification scheduled at=\(ProbePacket.now)")
    } catch {
      NSLog("watchProbe phone notification failed %@", String(describing: error))
    }
  }
}
