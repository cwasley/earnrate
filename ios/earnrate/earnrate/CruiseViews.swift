import SwiftUI

// Cruise mode on the trip page: the line, its ports and dates over the
// page, then booking the cruise, the onboard account, the cards in port,
// excursions, and getting to the ship, in the order the engine gives.

// The cruise over the page: the line, the flags and places of its ports,
// its days, and Edit, which opens the sheet.
struct CruiseHeader: View {
    let cruise: Trip.Cruise
    let edit: String
    let open: () -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Button(action: open) {
            // At the accessibility sizes Edit goes under the words, so the
            // line's name and places keep the row's width.
            let layout = size.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
                : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
            layout {
                if !size.isAccessibilitySize {
                    Image(systemName: "ferry")
                        .foregroundStyle(.tint)
                        .frame(width: 36, height: 36)
                        .background(Color("AccentColor").opacity(0.14), in: Circle())
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(cruise.line)
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Color.primary)
                    if size.isAccessibilitySize {
                        Text(cruise.flags).accessibilityHidden(true)
                        Text(cruise.places)
                    } else {
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(cruise.flags).accessibilityHidden(true)
                            Text(cruise.places)
                        }
                    }
                    if let when = cruise.when {
                        Text(when)
                    }
                }
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
                .fixedSize(horizontal: false, vertical: true)
                if !size.isAccessibilitySize { Spacer(minLength: 8) }
                Text(edit)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.tint)
                    .fixedSize()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

struct CruiseSections: View {
    let cruise: Trip.Cruise
    let open: (Route) -> Void

    var body: some View {
        ForEach(cruise.order, id: \.self) { id in
            Group {
                switch id {
                case "cruise": CruiseBookSection(book: cruise.book, open: open)
                case "onboard": CruiseOnboardSection(onboard: cruise.onboard)
                case "port": CruisePortSections(port: cruise.port)
                case "excursions": CruiseExcursionsSection(excursions: cruise.excursions)
                default: TripSections(state: cruise.state, order: [id], packTitle: cruise.state.packTitle, open: open)
                }
            }
            .id("trip-\(id)")
        }
    }
}

private extension TripChip {
    init(_ chip: Trip.Cruise.Chip) {
        let tone: Tone = switch chip.tone {
        case "accent": .accent
        case "positive": .positive
        default: .plain
        }
        self.init(text: chip.text, tone: tone)
    }
}

// The travel-site booking and booking with the line, side by side.
private struct CruiseBookSection: View {
    let book: Trip.Cruise.Book
    let open: (Route) -> Void

    var body: some View {
        Section {
            Pairs {
                ForEach(book.tiles) { TripBookTile(book: $0, open: open) }
                if book.tiles.count == 1 {
                    Color.clear.frame(maxWidth: .infinity, maxHeight: 0)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .tilesRow()
        } header: {
            SectionTitle(book.title)
        } footer: {
            if let note = book.note {
                Text(note).foregroundStyle(Color.inkSecondary)
            }
        }
    }
}

// The card to put on the onboard account, and how it's worked out.
private struct CruiseOnboardSection: View {
    let onboard: Trip.Cruise.Onboard
    @State private var how = false

    var body: some View {
        Section {
            if let pick = onboard.pick {
                RowLink(value: Route.card(pick.card.id)) {
                    TripCardLine(card: pick.card, rate: pick.rate, label: onboard.label) {
                        chips(pick.chips)
                    }
                }
            }
            if !onboard.facts.isEmpty {
                AccountFactTiles(facts: onboard.facts)
            }
            if let note = onboard.factNote {
                Text(note)
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            DisclosureGroup(isExpanded: $how) {
                VStack(alignment: .leading, spacing: 10) {
                    if let rule = onboard.rule { fact(rule.title, [rule.text]) }
                    fact(onboard.assumes.title, onboard.assumes.lines)
                    ForEach(onboard.sources, id: \.title) { fact($0.title, $0.lines) }
                    if let confidence = onboard.confidence { fact(confidence.title, [confidence.text]) }
                }
                .padding(.vertical, 4)
            } label: {
                Text(onboard.howTitle)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.tint)
            }
            .disclosureGroupStyle(RowDisclosureStyle())
        } header: {
            TitleWithNote(title: onboard.title, note: onboard.note)
        }
        .surfaceRows()
    }

    private func fact(_ title: String, _ lines: [String]) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(Color.inkSecondary)
                .textCase(.uppercase)
            ForEach(lines, id: \.self) {
                Text($0)
                    .font(.footnote)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

// The onboard account's facts, a tile each side by side; at the
// accessibility sizes one under another, so a value never squeezes.
private struct AccountFactTiles: View {
    let facts: [Trip.Cruise.AccountFact]
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 8))
        layout {
            ForEach(facts) { fact in
                VStack(alignment: .leading, spacing: 2) {
                    if !size.isAccessibilitySize {
                        Image(systemName: symbol(fact))
                            .font(.title3.weight(.semibold))
                            .foregroundStyle(.tint)
                            .padding(.bottom, 4)
                            .accessibilityHidden(true)
                    }
                    Text(fact.label)
                        .font(.caption)
                        .foregroundStyle(Color.inkSecondary)
                    Text(fact.value)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.primary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, maxHeight: size.isAccessibilitySize ? nil : .infinity, alignment: .topLeading)
                .padding(10)
                .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .accessibilityElement(children: .combine)
            }
            // One fact keeps a tile's width, as two do.
            if facts.count == 1 && !size.isAccessibilitySize {
                Color.clear.frame(maxWidth: .infinity, maxHeight: 0)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func symbol(_ fact: Trip.Cruise.AccountFact) -> String {
        switch fact.id {
        case "charged": "receipt"
        case "hold": "lock"
        default:
            switch fact.currency {
            case "USD": "dollarsign"
            case "EUR": "eurosign"
            case "GBP": "sterlingsign"
            case "AUD": "australiandollarsign"
            default: "banknote"
            }
        }
    }
}

@ViewBuilder func chips(_ chips: [Trip.Cruise.Chip]) -> some View {
    if !chips.isEmpty {
        FlowLayout(spacing: 6) {
            ForEach(chips, id: \.self) { TripChip($0) }
        }
    }
}

// In port: one list for the ports with the same picks, each with the
// local-currency line where the money isn't the dollar.
private struct CruisePortSections: View {
    let port: Trip.Cruise.Port

    var body: some View {
        ForEach(Array(port.groups.enumerated()), id: \.element.id) { i, group in
            Section {
                ForEach(group.rows) { row in
                    RowLink(value: Route.card(row.card.id)) {
                        TripCardLine(card: row.card, rate: row.rate) {
                            chips(row.chips)
                        }
                    }
                }
                if let line = group.allCharge ?? group.noBackup {
                    Text(line)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                }
                if let local = group.local {
                    CruiseLocalRow(local: local)
                }
            } header: {
                VStack(alignment: .leading, spacing: 6) {
                    if i == 0 {
                        TitleWithNote(title: port.title, note: port.flags.isEmpty ? nil : port.flags)
                        if let stay = port.stay {
                            Text(stay)
                                .font(.footnote)
                                .foregroundStyle(Color.inkSecondary)
                                .textCase(nil)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    if let title = group.title {
                        GroupLine(flags: group.flags, title: title, note: group.note)
                    }
                }
            }
            .surfaceRows()
        }
    }
}

// A group's line under In port: its flags and places, and a quiet note.
private struct GroupLine: View {
    let flags: String
    let title: String
    let note: String?
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
        layout {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(flags).accessibilityHidden(true)
                Text(title)
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Color.primary)
            if !size.isAccessibilitySize { Spacer(minLength: 8) }
            if let note {
                Text(note)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
        .textCase(nil)
    }
}

// "If a card machine offers U.S. dollars, choose pesos.", with the two
// choices a card machine shows and the one to tap.
private struct CruiseLocalRow: View {
    let local: Trip.Cruise.Local
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            if !size.isAccessibilitySize {
                Image(systemName: "creditcard")
                    .foregroundStyle(.tint)
                    .frame(width: 24)
                    .padding(.top, 2)
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 8) {
                Text(local.line)
                    .font(.subheadline.weight(.semibold))
                    .fixedSize(horizontal: false, vertical: true)
                FlowLayout(spacing: 8) {
                    Text(local.dollars)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(.fill.tertiary, in: Capsule())
                    HStack(spacing: 4) {
                        Image(systemName: "checkmark")
                        Text(local.local)
                    }
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.onAccent)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Color("AccentColor"), in: Capsule())
                }
                .accessibilityHidden(true)
            }
        }
    }
}

// Excursions: booked with the line it's a charge on the onboard account;
// booked in port it's paid like anything else there.
private struct CruiseExcursionsSection: View {
    let excursions: Trip.Cruise.Excursions

    var body: some View {
        Section {
            ForEach(excursions.rows) { row in
                if let card = row.card, let rate = row.rate {
                    RowLink(value: Route.card(card.id)) {
                        ExcursionLine(row: row, card: card, rate: rate)
                    }
                }
            }
        } header: {
            SectionTitle(excursions.title)
        }
        .surfaceRows()
    }
}

private struct ExcursionLine: View {
    let row: Trip.Cruise.Excursion
    let card: CardRow
    let rate: String
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            if !size.isAccessibilitySize {
                Image(systemName: row.id == "line" ? "ferry" : "mappin.and.ellipse")
                    .foregroundStyle(.tint)
                    .frame(width: 24)
                    .padding(.top, 2)
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(row.title)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Color.primary)
                Text(row.line)
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
                if size.isAccessibilitySize {
                    Text("\(card.narrowName) \(Text(rate).foregroundStyle(.tint))")
                        .font(.subheadline.weight(.semibold))
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            if !size.isAccessibilitySize {
                Spacer(minLength: 8)
                CardArtView(art: card.art, width: 36)
                    .padding(.top, 2)
                    .accessibilityLabel(card.narrowName)
                Text(rate)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.tint)
                    .fixedSize()
            }
        }
        .accessibilityElement(children: .combine)
    }
}
