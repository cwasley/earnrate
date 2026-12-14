import SwiftUI

// The trip page's plan, below the best card abroad and the switch: the
// sections in the order the engine gives, each row opening its detail.

struct TripSections: View {
    let state: TripState
    let order: [String]
    let packTitle: String

    var body: some View {
        ForEach(order, id: \.self) { id in
            Group {
                switch id {
                case "pack": TripPackSection(state: state, title: packTitle)
                case "book": TripBookSections(state: state)
                case "coverage": TripCoverageSection(state: state)
                case "credits": TripCreditsSection(state: state)
                case "whileThere": TripWhileThereSection(state: state)
                case "addCards": TripAddCardsSection(state: state)
                default: EmptyView()
                }
            }
            .id("trip-\(id)")
        }
    }
}

// A section's title with a quiet note at its end ("Every card").
private struct TitleWithNote: View {
    let title: String
    let note: String?
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        if size.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 2) {
                SectionTitle(title)
                if let note { noteText(note) }
            }
        } else {
            HStack(alignment: .firstTextBaseline) {
                SectionTitle(title)
                Spacer(minLength: 8)
                if let note {
                    noteText(note)
                        .multilineTextAlignment(.trailing)
                }
            }
        }
    }

    private func noteText(_ note: String) -> some View {
        Text(note)
            .font(.footnote)
            .foregroundStyle(Color.inkSecondary)
            .textCase(nil)
    }
}

// A small chip: gray, or the accent's tint for the backup.
private struct TripChip: View {
    let text: String
    var tone: Tone = .plain

    enum Tone {
        case plain
        case accent
        case positive
    }

    var body: some View {
        Text(text)
            .font(.caption.weight(tone == .plain ? .medium : .semibold))
            .foregroundStyle(foreground)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(background, in: Capsule())
            .fixedSize(horizontal: false, vertical: true)
    }

    private var foreground: AnyShapeStyle {
        switch tone {
        case .plain: AnyShapeStyle(Color.primary)
        case .accent: AnyShapeStyle(.tint)
        case .positive: AnyShapeStyle(Color.positive)
        }
    }

    private var background: AnyShapeStyle {
        switch tone {
        case .plain: AnyShapeStyle(.fill.tertiary)
        case .accent: AnyShapeStyle(Color("AccentColor").opacity(0.14))
        case .positive: AnyShapeStyle(Color.positive.opacity(0.14))
        }
    }
}

// Side by side, or one above the other at the accessibility sizes.
private struct Pairs<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var size
    @ViewBuilder let content: Content

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 10))
        layout { content }
    }
}

// A tile on the backdrop: the surface, rounded, as the list's rows are.
private extension View {
    func tile() -> some View {
        padding(14)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }

    // A row of tiles drawn on the backdrop, not on a list row's surface.
    func tilesRow() -> some View {
        listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
    }
}

// With no cards saved: every card's best two abroad, side by side.
struct TripPairSection: View {
    let pair: TripState.Pair
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Section {
            Pairs {
                ForEach(Array(pair.cards.enumerated()), id: \.element.id) { i, c in
                    if i > 0 && !size.isAccessibilitySize {
                        Divider()
                    }
                    NavigationLink(value: Route.card(c.card.id)) {
                        VStack(alignment: .leading, spacing: 6) {
                            if !size.isAccessibilitySize {
                                CardArtView(art: c.card.art, width: 64)
                            }
                            WholeWords(c.card.narrowName)
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Color.primary)
                            Text(c.rate)
                                .font(.figure(.title))
                                .foregroundStyle(.tint)
                            TripChip(text: c.network)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless)
                    .navigationLinkIndicatorVisibility(.hidden)
                }
            }
            .padding(.vertical, 4)
        } header: {
            TitleWithNote(title: pair.title, note: pair.note)
        } footer: {
            if let line = pair.line {
                Text(line)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
        .surfaceRows()
    }
}

// Also pack (Also in your pocket): each card for its one best kind abroad,
// and the backup on another network.
private struct TripPackSection: View {
    let state: TripState
    let title: String

    var body: some View {
        if !state.pack.isEmpty || state.noBackup != nil {
            Section {
                ForEach(state.pack) { row in
                    RowLink(value: Route.card(row.card.id)) {
                        TripCardLine(card: row.card, rate: row.rate) {
                            if row.kind != nil || row.backup != nil {
                                FlowLayout(spacing: 6) {
                                    if let kind = row.kind { TripChip(text: kind) }
                                    if let backup = row.backup { TripChip(text: backup, tone: .accent) }
                                    if let network = row.network { TripChip(text: network) }
                                }
                            }
                        }
                    }
                }
                if let none = state.noBackup {
                    Text(none)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                }
            } header: {
                SectionTitle(title)
            }
            .surfaceRows()
        }
    }
}

// A card's row: its picture, its name and what's under it, and a figure at
// the end; at the accessibility sizes the figure goes under the name.
private struct TripCardLine<Below: View>: View {
    let card: CardRow
    let rate: String
    var title: String?
    @ViewBuilder let below: Below
    @Environment(\.dynamicTypeSize) private var size

    private var name: some View {
        WholeWords(card.narrowName)
            .font(title == nil ? .body.weight(.semibold) : .subheadline)
            .foregroundStyle(title == nil ? Color.primary : Color.inkSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var figure: some View {
        Text(rate)
            .font(.body.weight(.semibold))
            .foregroundStyle(.tint)
            .fixedSize()
    }

    var body: some View {
        if size.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 4) {
                if let title {
                    Text(title).font(.body.weight(.semibold))
                }
                name
                figure
                below
            }
            .accessibilityElement(children: .combine)
        } else {
            HStack(alignment: .top, spacing: 12) {
                CardArtView(art: card.art, width: 44)
                    .padding(.top, 2)
                VStack(alignment: .leading, spacing: 4) {
                    if let title {
                        Text(title).font(.body.weight(.semibold))
                    }
                    name
                    below
                }
                Spacer(minLength: 8)
                figure
            }
            .accessibilityElement(children: .combine)
        }
    }
}

// Book with: the flights and hotels tiles, who else earns the same and why
// the pick was named; in the U.S. the car rental row; with no cards, the
// highest rates with an annual fee.
private struct TripBookSections: View {
    let state: TripState
    @State private var why: Set<String> = []
    @State private var feeOpen = false

    var body: some View {
        Section {
            Pairs {
                ForEach(state.tiles) { TripBookTile(book: $0) }
            }
            .tilesRow()
        } header: {
            TitleWithNote(title: state.bookTitle, note: state.bookNote)
        } footer: {
            notes(state.notes.filter { $0.key != state.rental?.key })
        }

        if let rental = state.rental, let card = rental.card, let rate = rental.rate {
            Section {
                RowLink(value: Route.card(card.id)) {
                    HStack(alignment: .top, spacing: 12) {
                        TripIcon(key: rental.key)
                        TripCardLine(card: card, rate: rate, title: rental.label) {
                            if let via = rental.via { TripChip(text: via) }
                        }
                    }
                }
            } footer: {
                notes(state.notes.filter { $0.key == rental.key })
            }
            .surfaceRows()
        }

        if let fee = state.fee {
            Section {
                DisclosureGroup(isExpanded: $feeOpen) {
                    ForEach(fee.picks) { pick in
                        if let card = pick.card, let rate = pick.rate {
                            RowLink(value: Route.card(card.id)) {
                                TripCardLine(card: card, rate: rate, title: pick.label) {
                                    if let via = pick.via { TripChip(text: via) }
                                }
                            }
                        }
                    }
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(fee.title)
                            .font(.body.weight(.semibold))
                        Text(fee.text)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                }
                .disclosureGroupStyle(RowDisclosureStyle())
            }
            .surfaceRows()
        }
    }

    @ViewBuilder private func notes(_ notes: [TripState.Note]) -> some View {
        if !notes.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(notes) { note in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(note.text)
                            .foregroundStyle(Color.inkSecondary)
                        if let reason = note.why {
                            Button {
                                withAnimation(.snappy) {
                                    if why.contains(note.key) { why.remove(note.key) } else { why.insert(note.key) }
                                }
                            } label: {
                                HStack(spacing: 4) {
                                    Text(state.whyLabel)
                                    Image(systemName: "chevron.forward")
                                        .font(.caption2.weight(.semibold))
                                        .rotationEffect(.degrees(why.contains(note.key) ? 90 : 0))
                                }
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(.tint)
                            }
                            .buttonStyle(.plain)
                            .accessibilityValue(why.contains(note.key) ? "Expanded" : "Collapsed")
                            if why.contains(note.key) {
                                Text(reason)
                                    .foregroundStyle(Color.inkSecondary)
                                    .transition(.opacity)
                            }
                        }
                    }
                }
            }
            .font(.footnote)
        }
    }
}

// The icon for a kind of booking or coverage; at the accessibility sizes
// it gives its room to the words.
private struct TripIcon: View {
    let key: String
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        if !size.isAccessibilitySize { icon }
    }

    private var icon: some View {
        Image(systemName: symbol)
            .foregroundStyle(.tint)
            .frame(width: 24)
            .padding(.top, 2)
            .accessibilityHidden(true)
    }

    private var symbol: String {
        switch key {
        case "travel.flights": "airplane"
        case "travel.hotels": "bed.double"
        case "travel.car_rental", "rental": "car.side"
        case "phone": "iphone"
        default: "circle"
        }
    }
}

// A booking tile: the kind, the card, its rate, the site it needs and its
// unused credit. At the accessibility sizes the icon and card picture give
// their room to the words.
private struct TripBookTile: View {
    let book: TripState.Book
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        if let card = book.card, let rate = book.rate {
            NavigationLink(value: Route.card(card.id)) {
                content(card, rate)
                    .tile()
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .navigationLinkIndicatorVisibility(.hidden)
        } else {
            Text(book.label)
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
                .tile()
        }
    }

    private func content(_ card: CardRow, _ rate: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                if !size.isAccessibilitySize {
                    Image(systemName: book.key == "travel.hotels" ? "bed.double" : "airplane")
                        .font(.caption)
                        .foregroundStyle(.tint)
                }
                Text(book.label)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if !size.isAccessibilitySize {
                CardArtView(art: card.art, width: 40)
            }
            WholeWords(card.narrowName)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.primary)
                .fixedSize(horizontal: false, vertical: true)
            Text(rate)
                .font(.figure(.title2))
                .foregroundStyle(.tint)
            FlowLayout(spacing: 6) {
                if let via = book.via { TripChip(text: via) }
                if let credit = book.credit { TripChip(text: credit, tone: .positive) }
            }
            if let terms = book.creditTerms {
                Text(terms)
                    .font(.caption)
                    .foregroundStyle(Color.inkSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .multilineTextAlignment(.leading)
        .accessibilityElement(children: .combine)
    }
}

// Rental car and phone coverage, each opening the protection's own screen.
private struct TripCoverageSection: View {
    let state: TripState

    var body: some View {
        Section {
            ForEach(state.coverage) { row in
                RowLink(value: Route.protection(row.id)) {
                    HStack(alignment: .top, spacing: 12) {
                        TripIcon(key: row.id)
                        VStack(alignment: .leading, spacing: 3) {
                            FlowLayout(spacing: 6) {
                                Text(row.title)
                                    .font(.body)
                                    .foregroundStyle(Color.primary)
                                if let tag = row.tag {
                                    TripChip(text: tag, tone: tag == "Primary" ? .positive : .plain)
                                }
                            }
                            Text(row.line)
                                .font(.subheadline)
                                .foregroundStyle(Color.inkSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        } header: {
            SectionTitle(state.coverageTitle)
        }
        .surfaceRows()
    }
}

// The travel credits to use, each opening where it's marked used.
private struct TripCreditsSection: View {
    let state: TripState

    var body: some View {
        if !state.credits.isEmpty {
            Section {
                ForEach(Array(stride(from: 0, to: state.credits.count, by: 2)), id: \.self) { i in
                    Pairs {
                        ForEach(state.credits[i..<min(i + 2, state.credits.count)]) { credit in
                            NavigationLink(value: Route.credit(credit.cardId, credit.creditId)) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(credit.figure)
                                        .font(.figure(.title2))
                                        .foregroundStyle(Color.primary)
                                    Text(credit.name)
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(Color.primary)
                                    Text(credit.detail)
                                        .font(.caption)
                                        .foregroundStyle(Color.inkSecondary)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                                .multilineTextAlignment(.leading)
                                .tile()
                                .contentShape(Rectangle())
                                .accessibilityElement(children: .combine)
                            }
                            .buttonStyle(.borderless)
                            .navigationLinkIndicatorVisibility(.hidden)
                        }
                        if i + 1 >= state.credits.count {
                            Color.clear.frame(maxWidth: .infinity, maxHeight: 0)
                        }
                    }
                    .tilesRow()
                }
            } header: {
                SectionTitle(state.creditsTitle)
            }
        }
    }
}

// A U.S. trip: the card for each kind of purchase there, each opening its
// answer.
private struct TripWhileThereSection: View {
    let state: TripState

    var body: some View {
        if !state.whileThere.isEmpty {
            Section {
                ForEach(state.whileThere) { row in
                    RowLink(value: Route.answer(row.query)) {
                        TripCardLine(card: row.card, rate: row.rate, title: row.label) {
                            EmptyView()
                        }
                    }
                }
            } header: {
                SectionTitle(state.whileThereTitle)
            }
            .surfaceRows()
        }
    }
}

// With no cards saved: a way to add them.
private struct TripAddCardsSection: View {
    @Environment(AppModel.self) private var model
    let state: TripState

    var body: some View {
        if let add = state.addCards {
            Section {
                Button {
                    model.addingCards = true
                } label: {
                    Label(add, systemImage: "plus.circle")
                        .font(.body.weight(.semibold))
                }
            }
            .surfaceRows()
        }
    }
}
