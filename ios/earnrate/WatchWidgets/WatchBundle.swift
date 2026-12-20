import SwiftUI
import WidgetKit

@main
struct WatchBundle: WidgetBundle {
    var body: some Widget {
        WatchGlance()
        BonusRingWidget()
        StackWidget()
    }
}

struct FaceEntry: TimelineEntry {
    let date: Date
    let face: WatchFace
}

// The face file as the widgets read it: the picks until they expire, then a
// neutral entry, since nothing runs in the background to take them down.
// The zone is checked only here, so the Watch app reloads the widgets after
// a zone change and each snapshot.
enum FaceTimeline {
    static func read(at now: Date) -> WatchFace {
        guard let url = SnapshotStore.faceFile() else { return .none }
        return SnapshotStore.readFace(url, now: now)
    }

    static func entries(at now: Date) -> [FaceEntry] {
        let face = read(at: now)
        var entries = [FaceEntry(date: now, face: face)]
        if face != .none {
            let until = Date(timeIntervalSince1970: Double(face.until) / 1000)
            entries.append(FaceEntry(date: until, face: .none))
        }
        return entries
    }
}
