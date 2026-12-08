import SwiftUI

// Keep or replace, on a saved fee card's page beside whether its fee is
// worth it: what the card adds to the wallet after its fee, and which
// cheaper cards would keep the most of that. The card page works it out on
// opening (on the second engine, so it never holds up the page); the verdict
// and its bars show then, the cheaper cards a tap away. Worked out on the
// typical month, and it says so.
struct KeepOrReplaceSection: View {
    @Environment(AppModel.self) private var model
    let id: String
    let keep: CardPage.Keep
    let answer: KeepAnswer?
    let failure: String?
    // Asked for or being worked out; until then (a card held alone) only
    // the button shows.
    let working: Bool
    let ask: () -> Void
    let retry: () -> Void

    // Whether the cheaper cards show, not just the verdict and its bars.
    @State private var asked: Bool
    @State private var open: String?

    init(id: String, keep: CardPage.Keep, answer: KeepAnswer?, failure: String?, working: Bool, asked: Bool = false, ask: @escaping () -> Void, retry: @escaping () -> Void) {
        self.id = id
        self.keep = keep
        self.answer = answer
        self.failure = failure
        self.working = working
        self.ask = ask
        self.retry = retry
        _asked = State(initialValue: asked)
    }

    var body: some View {
        Section {
            if answer == nil && failure == nil && !working {
                compareButton
            } else if let answer {
                content(answer)
            } else if let failure {
                VStack(alignment: .leading, spacing: 10) {
                    Label(model.home?.failed.keep ?? "", systemImage: "exclamationmark.triangle")
                        .font(.subheadline.weight(.semibold))
                    Text(failure)
                        .font(.footnote)
                        .foregroundStyle(Color.inkSecondary)
                    Button(model.home?.failed.retry ?? "", action: retry)
                        .font(.subheadline.weight(.semibold))
                        .buttonStyle(.bordered)
                        .buttonBorderShape(.capsule)
                }
                .padding(.vertical, 4)
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity)
            }
        } header: {
            SectionTitle(keep.title)
        }
        .sensoryFeedback(.selection, trigger: open)
    }

    @ViewBuilder
    private func content(_ k: KeepAnswer) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(k.verdict)
                .font(.headline)
            ValueBars(bars: k.bars.map { bar in
                ValueBar(label: bar.label, value: bar.value, amount: bar.amount, kind: Self.kind(bar.kind))
            })
            if k.unsaid != nil {
                NavigationLink(value: Route.settings(id, .credits)) {
                    HStack(spacing: 8) {
                        Text(k.unsaidButton)
                            .font(.subheadline.weight(.semibold))
                        Spacer(minLength: 0)
                        RowChevron()
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .navigationLinkIndicatorVisibility(.hidden)
            }
        }
        .padding(.vertical, 4)
        if !asked {
            compareButton
        } else {
            cheaper(k)
        }
    }

    private var compareButton: some View {
        HStack(spacing: 10) {
            Button(keep.button) {
                withAnimation(.snappy) { asked = true }
                ask()
            }
            .font(.subheadline.weight(.semibold))
            .buttonStyle(.bordered)
            .buttonBorderShape(.capsule)
            InfoButton(lines: [keep.lead], label: keep.title)
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private func cheaper(_ k: KeepAnswer) -> some View {
        ForEach(k.replacements) { r in
            ReplacementRow(row: r, cardPage: k.cardPage, expanded: open == r.id) {
                withAnimation(.snappy) { open = open == r.id ? nil : r.id }
            }
        }
        DisclosureGroup(k.whyTitle) {
            VStack(alignment: .leading, spacing: 8) {
                Text(k.lead)
                    .foregroundStyle(.primary)
                ForEach([k.saved, k.unsaid].compactMap { $0 } + k.notes + k.members + [k.math, k.perks], id: \.self) {
                    Text($0)
                }
            }
            .font(.footnote)
            .foregroundStyle(Color.inkSecondary)
        }
        .font(.subheadline)
        DisclosureGroup(k.assumesTitle) {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(k.assumes, id: \.self) { Text($0) }
            }
            .font(.footnote)
            .foregroundStyle(Color.inkSecondary)
        }
        .font(.subheadline)
    }

    private static func kind(_ kind: String) -> ValueBar.Kind {
        switch kind {
        case "cost": .cost
        case "maybe": .maybe
        default: .gain
        }
    }
}

// A cheaper card: name, how much it keeps, and what it would add a year. A
// tap shows the rest, with its card page.
private struct ReplacementRow: View {
    let row: KeepAnswer.Replacement
    let cardPage: String
    let expanded: Bool
    let toggle: () -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button(action: toggle) {
                line.contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(expanded ? "Hides the details" : "Shows the details")
            if expanded {
                VStack(alignment: .leading, spacing: 6) {
                    Text(row.detail)
                    ForEach(row.extras, id: \.self) { Text($0) }
                    NavigationLink(value: Route.card(row.card.id)) {
                        HStack(spacing: 8) {
                            Text(cardPage)
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(.tint)
                            Spacer(minLength: 0)
                            RowChevron()
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless)
                    .navigationLinkIndicatorVisibility(.hidden)
                }
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
                .padding(.leading, size.isAccessibilitySize ? 0 : 42)
                .transition(.opacity)
            }
        }
    }

    private var line: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            if !size.isAccessibilitySize {
                CardArtView(art: row.card.art, width: 32)
                    .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 4 }
            }
            VStack(alignment: .leading, spacing: 3) {
                LedgerLine(wholeName: NameFit.longestWord(row.card.shortName, size)) {
                    WholeWords(row.card.shortName, narrow: row.card.narrowName)
                        .font(.body.weight(.semibold))
                } figure: {
                    HStack(alignment: .lastTextBaseline, spacing: 1) {
                        Text(row.net)
                            .font(.figure(.title3, weight: .semibold))
                        Text(row.per)
                            .font(.caption)
                            .foregroundStyle(Color.inkSecondary)
                    }
                }
                Text(row.short)
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
                if let same = row.samePoints {
                    Text(same)
                        .font(.caption)
                        .foregroundStyle(Color.inkSecondary)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}
