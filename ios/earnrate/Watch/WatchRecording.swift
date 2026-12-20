import Foundation

// Recording a purchase on the Watch: only while the phone books them
// (`WatchBooking.enabled`), as its snapshot says (`WatchScreen.recording`).
nonisolated enum WatchRecording {
    #if DEBUG
    // `-EarnrateWatchBooking YES`, for the fixtures, which have no phone.
    static let launched = argument("-EarnrateWatchBooking") == "YES"
    #else
    static let launched = false
    #endif

    static func enabled(_ screen: WatchScreen?, launched: Bool = launched) -> Bool {
        launched || screen?.recording == true
    }

    // A launch argument's value, read from the process: the Watch's privacy
    // manifest declares no defaults access.
    static func argument(_ flag: String, _ arguments: [String] = ProcessInfo.processInfo.arguments) -> String? {
        guard let i = arguments.firstIndex(of: flag), i + 1 < arguments.count else { return nil }
        return arguments[i + 1]
    }
}
