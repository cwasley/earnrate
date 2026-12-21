import SwiftUI

// Two cards side by side, as the site's /compare page has them, on the saved
// wallet: where each earns more, each one's year, what the other adds to a
// card held, the offers and the small print. Swapping the cards only swaps
// the columns; the answer is the same either way round.
struct CompareView: View {
    @Environment(AppModel.self) private var model
    let a: String
    let b: String

    @State private var screen: CompareScreen?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var flipped = false
    @State private var open: Set<String> = []
    @State private var refusal: String?
    @State private var width: CGFloat = 400
    @State private var barWidth: CGFloat = 390
    @State private var rowWidth: CGFloat = 0
    @ScaledMetric(relativeTo: .subheadline) private var column: CGFloat = 96
    @Environment(\.dynamicTypeSize) private var size
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var title: String {
        guard let screen else { return "" }
        return flipped ? screen.titleSwapped : screen.title
    }

    private var titles: [String] {
        guard let screen else { return [] }
        return [title, flipped ? screen.narrowTitleSwapped : screen.narrowTitle]
    }

    var body: some View {
        Group {
            if let screen {
                content(screen)
            } else if let failure {
                LoadFailed(title: model.home?.failed.compare ?? "", message: failure) {
                    self.failure = nil
                    attempt += 1
                }
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                BarTitle(titles: titles, barWidth: barWidth, marked: true)
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { barWidth = $0 }
        .task(id: "\(model.revision)|\(attempt)") {
            if let ready = model.cachedCompare(a, b) {
                screen = ready
                return
            }
            do {
                screen = try await model.compareCards(a, b)
                failure = nil
            } catch {
                guard !Task.isCancelled else { return }
                failure = error.localizedDescription
            }
        }
        .sensoryFeedback(.selection, trigger: flipped)
        .refusalAlert($refusal)
    }

    // The tables' labels over the cards' values wherever a label's word
    // can't fit beside the two columns.
    private func stacked(_ s: CompareScreen) -> Bool {
        if size.isAccessibilitySize { return true }
        guard rowWidth > 0 else { return false }
        let room = rowWidth - column * 2 - 8 * 2 - 16
        let font = NameFit.font(.subheadline, .semibold, size)
        let labels = (s.wins.rows + (s.wins.more?.rows ?? [])).map(\.label) + (s.year.rows + s.small.rows).map(\.label)
        return labels.contains { !NameFit.fits($0, font: font, width: room, lines: .max) }
    }

    private func content(_ s: CompareScreen) -> some View {
        let sides = Sides(screen: s, flipped: flipped)
        let stacked = stacked(s)
        return List {
            Section {
            } header: {
                header(s, sides)
                    .measuredWidth($width)
                    .textCase(nil)
                    .padding(.bottom, 4)
            }

            Group {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(s.verdict)
                            .font(.title3.weight(.semibold))
                            .foregroundStyle(Color.primary)
                            .fixedSize(horizontal: false, vertical: true)
                        if let transfer = s.transfer {
                            Text(transfer)
                                .font(.subheadline)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { rowWidth = $0 }
                    .padding(.vertical, 4)
                }

                Section {
                    if !stacked {
                        ColumnHeads(sides: sides)
                    }
                    ForEach(s.wins.rows) { row in
                        rateRow(row, sides, stacked: stacked)
                    }
                    if let more = s.wins.more {
                        DisclosureGroup(more.label) {
                            ForEach(more.rows) { row in
                                rateRow(row, sides, stacked: stacked)
                            }
                        }
                        .font(.subheadline.weight(.semibold))
                    }
                } header: {
                    SectionTitle(s.wins.title)
                } footer: {
                    Notes(lines: s.wins.notes)
                }

                Section {
                    if !stacked {
                        ColumnHeads(sides: sides)
                    }
                    ForEach(s.year.rows) { line in
                        LineRow(line: line, sides: sides, emphasis: line.total, stacked: stacked)
                    }
                } header: {
                    SectionTitle(s.year.title)
                } footer: {
                    Notes(lines: [s.basis] + s.year.notes)
                }
                if !model.spending.isEmpty {
                    Section {
                        FigureDetails(onlyYours: true)
                    }
                    .surfaceRows()
                }

                if let together = s.together {
                    Section {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(Array(together.lines.enumerated()), id: \.offset) { i, line in
                                Text(line)
                                    .font(i == 0 ? .body : .subheadline)
                                    .foregroundStyle(i == 0 ? Color.primary : Color.inkSecondary)
                            }
                        }
                        .padding(.vertical, 2)
                    } header: {
                        SectionTitle(together.title)
                    }
                }

                Section {
                    ForEach(sides.offers) { offer in
                        OfferBlock(offer: offer, refusal: $refusal)
                    }
                } header: {
                    SectionTitle(s.offers.title)
                } footer: {
                    Notes(lines: [s.offers.mayDiffer])
                }

                Section {
                    if !stacked {
                        ColumnHeads(sides: sides)
                    }
                    ForEach(s.small.rows) { line in
                        LineRow(line: line, sides: sides, emphasis: false, small: true, stacked: stacked)
                    }
                } header: {
                    SectionTitle(s.small.title)
                }

                Section {
                    ForEach([sides.left, sides.right]) { card in
                        RowLink(value: Route.card(card.id)) {
                            CardListRow(card: card)
                        }
                        .accessibilityHint(s.cardPage)
                    }
                }
            }
            .surfaceRows()
        }
        .listSectionSpacing(.compact)
        .cardBackdrop([sides.left.art, sides.right.art])
        .washedBar([sides.left.art])
        .animation(reduceMotion ? nil : .snappy, value: flipped)
    }

    // The two cards at the top, side by side with the swap between them;
    // stacked at the largest text sizes.
    private func header(_ s: CompareScreen, _ sides: Sides) -> some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 6))
        return layout {
            CardSide(card: sides.left, width: cardWidth)
            Button {
                flipped.toggle()
            } label: {
                Image(systemName: size.isAccessibilitySize ? "arrow.up.arrow.down" : "arrow.left.arrow.right")
                    .font(.body.weight(.semibold))
                    .frame(width: 28, height: 28)
            }
            .buttonStyle(.glass)
            .buttonBorderShape(.circle)
            .padding(.top, size.isAccessibilitySize ? 0 : cardWidth * 54 / 86 / 2 - 18)
            .accessibilityLabel(s.swap)
            CardSide(card: sides.right, width: cardWidth)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 8)
    }

    private var cardWidth: CGFloat {
        size.isAccessibilitySize ? 96 : min((width - 70) / 2, 160)
    }

    @ViewBuilder
    private func rateRow(_ row: CompareScreen.RateRow, _ sides: Sides, stacked: Bool) -> some View {
        RateRowView(row: row, sides: sides, stacked: stacked, expanded: open.contains(row.id)) {
            withAnimation(.snappy) {
                if open.contains(row.id) { open.remove(row.id) } else { open.insert(row.id) }
            }
        }
    }
}

// The screen's two columns, left and right as shown: swapping flips which
// of the engine's a and b is on the left.
private struct Sides {
    let screen: CompareScreen
    let flipped: Bool

    var left: CardRow { flipped ? screen.b : screen.a }
    var right: CardRow { flipped ? screen.a : screen.b }

    func left(_ row: CompareScreen.RateRow) -> CompareScreen.Cell { flipped ? row.b : row.a }
    func right(_ row: CompareScreen.RateRow) -> CompareScreen.Cell { flipped ? row.a : row.b }
    func left(_ line: CompareScreen.Line) -> String { flipped ? line.b : line.a }
    func right(_ line: CompareScreen.Line) -> String { flipped ? line.a : line.b }

    func leftWins(_ winner: CompareScreen.Side?) -> Bool { winner == (flipped ? .b : .a) }
    func rightWins(_ winner: CompareScreen.Side?) -> Bool { winner == (flipped ? .a : .b) }

    var offers: [CompareScreen.Offer] {
        flipped ? screen.offers.cards.reversed() : screen.offers.cards
    }

    // What earning each rate takes, with the card it's on.
    func notes(_ row: CompareScreen.RateRow) -> [(card: CardRow, note: String)] {
        [(left, left(row).note), (right, right(row).note)].compactMap { card, note in
            note.map { (card, $0) }
        }
    }
}

// One card at the top: side by side, its name centered under it; at the
// largest text sizes, a small card with its name across the screen.
private struct CardSide: View {
    let card: CardRow
    let width: CGFloat
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let stacked = size.isAccessibilitySize
        VStack(alignment: stacked ? .leading : .center, spacing: 8) {
            CardArtView(art: card.art, width: width, shine: true, scales: false)
                .shadow(color: .black.opacity(0.15), radius: 6, y: 3)
            FittedName(card, style: .subheadline, weight: .semibold, lines: 3, width: stacked ? nil : width, alignment: stacked ? .leading : .center)
                .foregroundStyle(Color.primary)
            Text(card.fee)
                .font(.caption)
                .foregroundStyle(Color.inkSecondary)
                .multilineTextAlignment(stacked ? .leading : .center)
        }
        .frame(width: stacked ? nil : width)
        .frame(maxWidth: stacked ? .infinity : nil, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

// Each column's card over a table's rows, small.
private struct ColumnHeads: View {
    let sides: Sides
    @ScaledMetric(relativeTo: .subheadline) private var column: CGFloat = 96

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            Spacer(minLength: 0)
            head(sides.left)
            head(sides.right)
        }
        .accessibilityHidden(true)
    }

    private func head(_ card: CardRow) -> some View {
        FittedName(card, style: .caption, weight: .semibold, lines: 3, width: column, alignment: .trailing)
            .foregroundStyle(Color.inkSecondary)
            .frame(width: column, alignment: .trailing)
    }
}

// A purchase with both cards' rates, the higher one marked. A row whose
// rates come with conditions shows them on a tap.
private struct RateRowView: View {
    let row: CompareScreen.RateRow
    let sides: Sides
    let stacked: Bool
    let expanded: Bool
    let toggle: () -> Void
    @ScaledMetric(relativeTo: .subheadline) private var column: CGFloat = 96

    var body: some View {
        let notes = sides.notes(row)
        VStack(alignment: .leading, spacing: 8) {
            if notes.isEmpty {
                line(hasNotes: false)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(row.spoken)
            } else {
                Button(action: toggle) {
                    line(hasNotes: true)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(row.spoken)
                .accessibilityHint(expanded ? "Hides the details" : "Shows the details")
                .accessibilityAddTraits(.isButton)
            }
            if expanded {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(notes, id: \.card.id) { item in
                        VStack(alignment: .leading, spacing: 1) {
                            WholeWords(item.card.shortName, narrow: item.card.narrowName)
                                .font(.caption.weight(.semibold))
                            Text(item.note)
                                .font(.footnote)
                        }
                    }
                }
                .foregroundStyle(Color.inkSecondary)
                .transition(.opacity)
            }
        }
    }

    @ViewBuilder
    private func line(hasNotes: Bool) -> some View {
        if stacked {
            VStack(alignment: .leading, spacing: 6) {
                label(hasNotes: hasNotes)
                stacked(sides.left, sides.left(row), sides.leftWins(row.winner))
                stacked(sides.right, sides.right(row), sides.rightWins(row.winner))
            }
        } else {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                label(hasNotes: hasNotes)
                    .frame(maxWidth: .infinity, alignment: .leading)
                RateText(cell: sides.left(row), wins: sides.leftWins(row.winner))
                    .frame(width: column, alignment: .trailing)
                RateText(cell: sides.right(row), wins: sides.rightWins(row.winner))
                    .frame(width: column, alignment: .trailing)
            }
        }
    }

    // The chevron is part of the text, joined to the last word by a
    // no-break space, so a label that wraps carries it on its last line.
    private func label(hasNotes: Bool) -> some View {
        var text = Text(row.label)
            .font(.subheadline)
            .foregroundStyle(Color.primary)
        if hasNotes {
            let chevron = Text(Image(systemName: expanded ? "chevron.up" : "chevron.down"))
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color.inkSecondary)
            text = Text("\(text)\u{00A0}\(chevron)")
        }
        return text.fixedSize(horizontal: false, vertical: true)
    }

    private func stacked(_ card: CardRow, _ cell: CompareScreen.Cell, _ wins: Bool) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            WholeWords(card.narrowName)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
            RateText(cell: cell, wins: wins)
        }
    }
}

private struct RateText: View {
    let cell: CompareScreen.Cell
    let wins: Bool

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 3) {
            if wins {
                Image(systemName: "checkmark.circle.fill")
                    .font(.caption)
                    .foregroundStyle(.tint)
            }
            Text(cell.rate)
                .font(cell.usable ? .figure(.body, weight: wins ? .semibold : .regular) : .footnote)
                .foregroundStyle(wins ? AnyShapeStyle(.tint) : cell.usable ? AnyShapeStyle(Color.primary) : AnyShapeStyle(Color.inkSecondary))
                .multilineTextAlignment(.trailing)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

// A line of the year or the small print: its label and both cards' values.
private struct LineRow: View {
    let line: CompareScreen.Line
    let sides: Sides
    let emphasis: Bool
    var small = false
    let stacked: Bool
    @ScaledMetric(relativeTo: .subheadline) private var column: CGFloat = 96

    var body: some View {
        Group {
            if stacked {
                VStack(alignment: .leading, spacing: 6) {
                    Text(line.label)
                        .font(.subheadline.weight(.semibold))
                    stacked(sides.left, sides.left(line), sides.leftWins(line.winner))
                    stacked(sides.right, sides.right(line), sides.rightWins(line.winner))
                }
            } else {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(line.label)
                        .font(emphasis ? .subheadline.weight(.semibold) : .subheadline)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    value(sides.left(line), wins: sides.leftWins(line.winner))
                        .frame(width: column, alignment: .trailing)
                    value(sides.right(line), wins: sides.rightWins(line.winner))
                        .frame(width: column, alignment: .trailing)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func value(_ text: String, wins: Bool) -> some View {
        Text(text)
            .font(emphasis ? .figure(.headline, weight: .semibold) : small ? .footnote : .subheadline.monospacedDigit())
            .foregroundStyle(wins ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.primary))
            .multilineTextAlignment(.trailing)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func stacked(_ card: CardRow, _ text: String, _ wins: Bool) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            WholeWords(card.narrowName)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
            value(text, wins: wins)
        }
    }
}

// One card's welcome offer, and what its repeat rule means for this person.
private struct OfferBlock: View {
    let offer: CompareScreen.Offer
    @Binding var refusal: String?
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                if !size.isAccessibilitySize {
                    CardArtView(art: offer.card.art, width: 32)
                }
                WholeWords(offer.card.shortName, narrow: offer.card.narrowName)
                    .font(.headline)
            }
            Text(offer.terms)
                .font(.subheadline)
            if let asOf = offer.asOf {
                Text(asOf)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let first = offer.firstYear {
                Text(first)
                    .font(.footnote)
            }
            if let yours = offer.yours {
                if offer.warn {
                    Warning(text: yours)
                } else {
                    Text(yours)
                        .font(.footnote)
                        .foregroundStyle(Color.caution)
                }
            }
            if let again = offer.again {
                Text(again)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let ask = offer.ask {
                AskField(ask: ask, refusal: $refusal)
            }
        }
        .padding(.vertical, 4)
    }
}

private struct Notes: View {
    let lines: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(lines, id: \.self) { Text($0) }
        }
        .font(.caption)
        .foregroundStyle(Color.inkSecondary)
        .padding(.top, 4)
    }
}

// Picks the second card for a comparison (or both, from Next card): your
// cards first, then the usual rivals, then every card, narrowed by search.
struct ComparePickerSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let first: String?
    @State private var path: [String] = []

    var body: some View {
        NavigationStack(path: $path) {
            ComparePickerList(first: first) { picked in
                if let first {
                    finish(first, picked)
                } else {
                    path.append(picked)
                }
            }
            .navigationDestination(for: String.self) { chosen in
                ComparePickerList(first: chosen) { finish(chosen, $0) }
            }
        }
        .presentationBackground(Color.canvas)
    }

    private func finish(_ a: String, _ b: String) {
        dismiss()
        model.push(.compare(a, b))
    }
}

private struct ComparePickerList: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let first: String?
    let pick: (String) -> Void

    @State private var query = ""
    @State private var barWidth: CGFloat = 390
    @State private var picker: ComparePicker?
    @State private var failure: String?
    @State private var attempt = 0

    private struct Key: Equatable {
        let query: String
        let revision: Int
        let attempt: Int
    }

    var body: some View {
        List {
            if let lead = picker?.lead, query.isEmpty {
                Section {
                } header: {
                    Text(lead)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                        .textCase(nil)
                }
            }
            ForEach(picker?.groups ?? []) { group in
                Section {
                    ForEach(group.cards) { card in
                        Button {
                            pick(card.id)
                        } label: {
                            HStack(spacing: 12) {
                                CardListRow(card: card)
                                Spacer(minLength: 4)
                                if card.held, group.id != "yours" {
                                    Text(model.home?.held ?? "")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.tint)
                                }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                } header: {
                    Text(group.title).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
            }
        }
        .canvasList()
        .navigationTitle(picker?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(role: .cancel) { dismiss() }
            }
            ToolbarItem(placement: .principal) {
                BarTitle(titles: picker.map { [$0.title, $0.narrowTitle] } ?? [], barWidth: barWidth)
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { barWidth = $0 }
        .overlay {
            if let failure {
                LoadFailed(title: model.home?.failed.cards ?? "", message: failure) {
                    self.failure = nil
                    attempt += 1
                }
            } else if let picker, picker.groups.isEmpty {
                ContentUnavailableView(picker.none, systemImage: "magnifyingglass")
            }
        }
        .searchHintColor(picker?.prompt ?? "")
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: picker?.prompt ?? "")
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .task(id: Key(query: query, revision: model.revision, attempt: attempt)) {
            do {
                picker = try await model.comparePicker(first: first, matching: query)
                failure = nil
            } catch {
                guard !Task.isCancelled else { return }
                failure = error.localizedDescription
            }
        }
    }
}
