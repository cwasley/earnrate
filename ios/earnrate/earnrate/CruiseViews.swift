import SwiftUI

// Cruise mode on the trip page: the line, its ports and dates over the
// page, then booking the cruise, the onboard account, the cards in port,
// excursions, and getting to the ship, in the order the engine gives.

extension Trip {
    struct CruiseSheet: Decodable {
        struct Line: Decodable, Hashable, Identifiable {
            let id: String
            let name: String
        }

        let label: String
        let line: String
        let lineTitle: String
        let findLine: String
        let another: String
        let from: String
        let ports: String
        let portsNote: String
        let leave: String
        let lines: [Line]
        let fromCommon: [Country]
        let portCommon: [Country]
        let portAll: [Country]
    }

    struct Cruise: Decodable {
        struct Chip: Decodable, Hashable {
            let text: String
            let tone: String // "plain", "accent" or "positive"
        }

        struct CardPick: Decodable, Identifiable {
            let card: CardRow
            let rate: String
            let chips: [Chip]
            var id: String { card.id }
        }

        struct Book: Decodable {
            let title: String
            let tiles: [TripState.Book]
            let note: String?
        }

        struct Fact: Decodable {
            let title: String
            let text: String
        }

        struct Assumes: Decodable {
            let title: String
            let lines: [String]
        }

        struct Onboard: Decodable {
            let title: String
            let note: String?
            let label: String
            let pick: CardPick?
            let howTitle: String
            let rule: Fact?
            let assumes: Assumes
            let confidence: Fact?
        }

        struct Local: Decodable {
            let line: String
            let dollars: String
            let local: String
        }

        struct Group: Decodable, Identifiable {
            let id: String
            let title: String?
            let flags: String
            let note: String?
            let rows: [CardPick]
            let noBackup: String?
            let allCharge: String?
            let local: Local?
        }

        struct Port: Decodable {
            let title: String
            let flags: String
            let groups: [Group]
        }

        struct Excursion: Decodable, Identifiable {
            let id: String // "line" or "port"
            let title: String
            let line: String
            let card: CardRow?
            let rate: String?
        }

        struct Excursions: Decodable {
            let title: String
            let rows: [Excursion]
        }

        let line: String
        let flags: String
        let places: String
        let when: String?
        let modeAuto: String?
        let modeOn: String?
        let order: [String]
        let book: Book
        let onboard: Onboard
        let port: Port
        let excursions: Excursions
        let state: TripState
        let how: [String]
    }
}

// The cruise over the page: the line, the flags and places of its ports,
// its days, and Edit, which opens the sheet.
struct CruiseHeader: View {
    let cruise: Trip.Cruise
    let edit: String
    let open: () -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Button(action: open) {
            HStack(alignment: .center, spacing: 12) {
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
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(cruise.flags).accessibilityHidden(true)
                        Text(cruise.places)
                    }
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
                    if let when = cruise.when {
                        Text(when)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 8)
                Text(edit)
                    .fontWeight(.semibold)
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
            DisclosureGroup(isExpanded: $how) {
                VStack(alignment: .leading, spacing: 10) {
                    if let rule = onboard.rule { fact(rule.title, [rule.text]) }
                    fact(onboard.assumes.title, onboard.assumes.lines)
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
