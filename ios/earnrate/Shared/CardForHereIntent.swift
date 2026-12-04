import AppIntents

// "Which card here?" from Siri, Spotlight, the Action button or the
// Control Center control: opens the app at Card for here, which looks up
// the store you're in (asking for location first, if it hasn't yet). Built
// into the widget extension too, so the control can name it; a foreground
// intent always runs in the app, where `HereOpener` routes it. App Store
// processing refuses a build whose intent metadata says "Apple"
// (tests/ios-intents.test.ts).
nonisolated struct CardForHereIntent: AppIntent {
    static let title: LocalizedStringResource = "Card for Here"
    static let description = IntentDescription("Opens earnrate at Card for here, which finds the store you're in and the card to use there.")
    static let supportedModes: IntentModes = .foreground

    func perform() async throws -> some IntentResult {
        await HereOpener.open()
        return .result()
    }
}
