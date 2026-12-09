import SwiftUI

// Route.scoreCredits: "Answer your credits first". `onDone` runs on its
// last button, once nothing is unanswered.
struct ScoreCreditsView: View {
    @Environment(AppModel.self) private var model
    let onDone: () -> Void

    init(onDone: @escaping () -> Void) {
        self.onDone = onDone
    }

    private var credits: WalletScore.Credits? {
        #if DEBUG
        (WalletScore.debugSample(model.screenshotDetail) ?? .creditsSample).credits
        #else
        nil
        #endif
    }

    var body: some View {
        List {
            Section("ScoreCreditsView") {
                if let credits {
                    Text(credits.lead)
                    ForEach(credits.cardIds, id: \.self) { Text($0) }
                    Button(credits.button, action: onDone)
                } else {
                    Button("Done", action: onDone)
                }
            }
        }
        .navigationTitle(credits?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
    }
}
