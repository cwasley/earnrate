import SwiftUI

// What the person last tapped on a deal, until they take it back.
struct DealEdited: Equatable {
    let key: String
    let edit: DealEdit
}

// The saved deals at an answer's store, beside the pick and never part of its
// rate. The first is whole; each other one is a line that opens.
struct DealBox: View {
    let rows: [AnswerDeals.Row]
    let pickId: String?
    // Every deal here is a line: a deal is already in the pick's place.
    var led = false
    let edited: DealEdited?
    let edit: (String, DealEdit) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let first = rows.first {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(rows) { row in
                        if row.id == first.id && !led {
                            DealWhole(row: row, onPick: row.card.id == pickId, edit: edit)
                        } else {
                            if row.id != first.id { Divider() }
                            DealBoxLine(row: row, edit: edit)
                        }
                    }
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay {
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(first.had ? Color.inkSecondary : Color.accentColor,
                                      style: StrokeStyle(lineWidth: 1, dash: first.had ? [4, 3] : []))
                }
            }
            // A deal marked added has Not added, unless it's now in the pick's place.
            if let edited, edited.edit == .hide || !rows.contains(where: { $0.key == edited.key }) {
                DealUndo(edited: edited, edit: edit)
            }
        }
        .multilineTextAlignment(.leading)
    }
}

private struct DealWhole: View {
    let row: AnswerDeals.Row
    let onPick: Bool
    let edit: (String, DealEdit) -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center, spacing: 12) {
                if size.isAccessibilitySize {
                    EmptyView()
                } else if onPick {
                    Image(systemName: "tag.fill")
                        .font(.body)
                        .foregroundStyle(.tint)
                        .accessibilityHidden(true)
                } else {
                    CardArtView(art: row.card.art, width: 40, scales: false)
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 3) {
                    WholeWords(row.title.wholeBank)
                        .font(.headline)
                        .foregroundStyle(Color.primary)
                        .fixedSize(horizontal: false, vertical: true)
                    DealFacts(row: row)
                }
                .accessibilityElement(children: .combine)
            }
            DealBankWords(row: row)
            DealButtons(row: row, edit: edit)
        }
    }
}

// "$5 back on $25", its card and "Not added · Ends Jan 30": a tap opens the
// rest.
private struct DealBoxLine: View {
    let row: AnswerDeals.Row
    let edit: (String, DealEdit) -> Void
    @State private var open = DealBox.startsOpen
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button {
                withAnimation(.snappy) { open.toggle() }
            } label: {
                HStack(spacing: 10) {
                    if !size.isAccessibilitySize {
                        CardArtView(art: row.card.art, width: 28, scales: false)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        WholeWords((row.had ? row.title : row.amount).wholeBank)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.primary)
                        WholeWords(row.card.name.wholeBank, narrow: row.card.narrowName.wholeBank)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                        if !open, let brief = row.brief {
                            Text(row.marked(brief, .footnote))
                                .font(.footnote)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    RowChevron()
                        .rotationEffect(.degrees(open ? 90 : 0))
                }
                .contentShape(Rectangle())
                .accessibilityElement(children: .combine)
            }
            .buttonStyle(.plain)
            .accessibilityHint(open ? "Hides the details" : "Shows the details")
            if open {
                DealFacts(row: row)
                    .accessibilityElement(children: .combine)
                DealBankWords(row: row)
                DealButtons(row: row, edit: edit)
            }
        }
        .sensoryFeedback(.selection, trigger: open)
    }
}

private extension AnswerDeals.Row {
    // "Added" in green where it starts a line.
    func marked(_ line: String, _ font: Font) -> AttributedString {
        var text = AttributedString(line.wholeBank)
        if let status, let range = text.range(of: status, options: .anchored) {
            text[range].foregroundColor = Color.positive
            text[range].font = font.weight(.semibold)
        }
        return text
    }
}

// "Added · 9 days left", and what it pays on the amount entered.
private struct DealFacts: View {
    let row: AnswerDeals.Row

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(row.marked(row.sub, .subheadline))
            if let pays = row.pays { Text(pays) }
        }
        .font(.subheadline)
        .foregroundStyle(Color.inkSecondary)
        .fixedSize(horizontal: false, vertical: true)
    }
}

// The bank's own words, where earnrate can't read all of them. They can run
// to pages, so a long one opens at a tap.
private struct DealBankWords: View {
    let row: AnswerDeals.Row
    @State private var open = DealBox.startsOpen
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        if let terms = row.terms {
            Button { open.toggle() } label: {
                Text(terms)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
                    .lineLimit(open ? nil : size.isAccessibilitySize ? 8 : 3)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityRemoveTraits(.isButton)
        }
    }
}

private struct DealButtons: View {
    let row: AnswerDeals.Row
    let edit: (String, DealEdit) -> Void

    var body: some View {
        FlowLayout(spacing: 8) {
            if let open = row.open {
                Button(open.wholeBank) { BankPages.open(row.bank) }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
            }
            if let added = row.addedButton {
                Button(added) { edit(row.key, .added) }
                    .buttonStyle(DealTextButton(inset: 8))
            }
            if let notAdded = row.notAddedButton {
                Button(notAdded) { edit(row.key, .notAdded) }
                    .buttonStyle(DealTextButton())
            }
            if let hide = row.hideButton {
                Button(hide) { edit(row.key, .hide) }
                    .buttonStyle(DealTextButton())
            }
        }
        .font(.subheadline.weight(.semibold))
    }
}

private struct DealTextButton: ButtonStyle {
    var inset: CGFloat = 0

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(.tint)
            .padding(.horizontal, inset)
            .padding(.vertical, 7)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}

private struct DealUndo: View {
    let edited: DealEdited
    let edit: (String, DealEdit) -> Void

    var body: some View {
        FlowLayout(spacing: 8) {
            Text(edited.edit == .hide ? "Deal hidden" : "Marked added")
                .foregroundStyle(Color.inkSecondary)
                .padding(.vertical, 7)
            Button("Undo") { edit(edited.key, edited.edit.undo) }
                .buttonStyle(DealTextButton(inset: 4))
                .fontWeight(.semibold)
        }
        .font(.subheadline)
    }
}

// A sure deal's card in the pick's place, with the pick right under it.
struct DealHero: View {
    let lead: AnswerDeals.Lead
    let pick: Answer.Pick
    let deal: DealBox?
    let usedLabel: String?
    let used: (RecordTarget) -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            NavigationLink(value: Route.card(lead.card.id)) {
                let layout = size.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
                    : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
                layout {
                    CardArtView(art: lead.card.art, width: size.isAccessibilitySize ? 56 : 114, shine: true, scales: false)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(lead.label)
                            .font(.caption2.weight(.bold))
                            .textCase(.uppercase)
                            .tracking(0.8)
                            .foregroundStyle(.tint)
                        WholeWords(lead.card.name.wholeBank, narrow: lead.card.narrowName.wholeBank)
                            .font(.headline)
                            .foregroundStyle(Color.primary)
                        WholeWords(lead.figure)
                            .font(.figure(.title))
                            .foregroundStyle(Color.primary)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .accessibilityElement(children: .combine)
            }
            .buttonStyle(.plain)
            .navigationLinkIndicatorVisibility(.hidden)

            Text(lead.line)
                .font(.subheadline)
                .foregroundStyle(Color.primary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.accentColor.opacity(0.1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))

            DealWithout(without: lead.without, pick: pick)
            if let deal { deal }
            if let usedLabel {
                UsedButton(label: usedLabel, name: lead.card.name) {
                    used(RecordTarget(cardId: lead.card.id, name: lead.card.name, art: lead.card.art))
                }
            }
        }
        .multilineTextAlignment(.leading)
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}

private struct DealWithout: View {
    let without: AnswerDeals.Lead.Without
    let pick: Answer.Pick
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let conditions = [pick.notWith, pick.site].compactMap { $0 }
            + (pick.compact?.conditions ?? []) + pick.siteLines + [pick.ends].compactMap { $0 }
        VStack(alignment: .leading, spacing: 8) {
            NavigationLink(value: Route.card(without.card.id)) {
                let layout = size.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                    : AnyLayout(HStackLayout(alignment: .center, spacing: 10))
                layout {
                    CardArtView(art: without.card.art, width: 40, scales: false)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(without.label)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                        WholeWords(without.card.name.wholeBank, narrow: without.card.narrowName.wholeBank)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.primary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    VStack(alignment: size.isAccessibilitySize ? .leading : .trailing, spacing: 2) {
                        Text(without.rate)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(without.rate.isCost ? Color.caution : Color.primary)
                        if let earned = without.earned {
                            Text(earned)
                                .font(.footnote)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .contentShape(Rectangle())
                .accessibilityElement(children: .combine)
            }
            .buttonStyle(.plain)
            .navigationLinkIndicatorVisibility(.hidden)
            if !conditions.isEmpty || !pick.warnings.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(conditions, id: \.self) { Text($0) }
                    ForEach(pick.warnings, id: \.self) { warning in
                        Label(warning, systemImage: "exclamationmark.triangle.fill")
                            .foregroundStyle(Color.caution)
                    }
                }
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay {
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(Color(.separator), lineWidth: 1)
        }
    }
}

extension DealBox {
    // `-EarnrateOpen deals:<saved>#lines=<store>`, for screenshots.
    static var startsOpen: Bool {
        #if DEBUG
        DealsFixture.launched?.opens("lines") == true
        #else
        false
        #endif
    }
}
