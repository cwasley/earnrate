import SwiftUI

// Works out a slow answer while the last one stays on screen, then hands it
// to `landed`. `waiting` turns on only once the wait is long enough to see,
// so a quick answer never flashes. When what was asked for has since changed,
// `landed` isn't called (the late answer would replace the newer one) and
// `waiting` is left to the newer ask.
@MainActor
func slowAnswer<Answer>(
    _ waiting: Binding<Bool>,
    _ work: () async throws -> Answer,
    landed: (Result<Answer, Error>) -> Void
) async {
    let showing = Task {
        try? await Task.sleep(for: .milliseconds(150))
        guard !Task.isCancelled else { return }
        waiting.wrappedValue = true
    }
    let result: Result<Answer, Error>
    do { result = .success(try await work()) } catch { result = .failure(error) }
    showing.cancel()
    guard !Task.isCancelled else { return }
    landed(result)
    waiting.wrappedValue = false
}

extension View {
    // The last answer, dimmed in place while the next is worked out.
    func dimmedWhile(_ waiting: Bool) -> some View {
        opacity(waiting ? 0.4 : 1)
            .animation(.default, value: waiting)
    }

    // VoiceOver's words for the wait: that it's loading (over an answer
    // already on screen), then the new answer's first words, `done`.
    func speaksWait(_ waiting: Bool, done: String?) -> some View {
        onChange(of: waiting) {
            guard let done else { return }
            AccessibilityNotification.Announcement(waiting ? "Loading" : "Loaded, \(done)").post()
        }
    }
}
