import SwiftUI
import WidgetKit

// What the widgets draw, from the sheet the app wrote. Here rather than in
// the widget extension so the app's debug builds can draw them too; the
// widgets pass their family in.

struct CheatSheetView: View {
    let sheet: WidgetSnapshot.Sheet?
    var empty: WidgetSnapshot.Empty? = nil
    let family: WidgetFamily
    @Environment(\.dynamicTypeSize) private var size

    // A Home Screen widget can't grow, and at the accessibility sizes its
    // labels and names were cut to a letter or two: they stop at the
    // largest standard size.
    private var shown: DynamicTypeSize { min(size, .xxxLarge) }

    var body: some View {
        Group {
            if let sheet {
                switch family {
                case .systemMedium: medium(sheet)
                default: small(sheet)
                }
            } else {
                WaitingView(text: empty?.text)
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    // A purchase none of the cards earn on ("Costco: None of your cards")
    // would take one of a few places; the app's sheet still shows it.
    private func earning(_ sheet: WidgetSnapshot.Sheet) -> [WidgetSnapshot.Row] {
        sheet.rows.filter { !$0.rate.isEmpty }
    }

    // The quarter and the first few purchases; a tap opens the cheat sheet.
    private func small(_ sheet: WidgetSnapshot.Sheet) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            SheetHeading(sheet: sheet, compact: true)
            ForEach(earning(sheet).prefix(shown.isAccessibilitySize ? 1 : shown >= .xLarge ? 2 : 3)) { row in
                SheetRow(row: row, compact: true)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL(AppLink.sheet.url)
    }

    // The pocket card: six purchases in two columns, each opening its answer.
    private func medium(_ sheet: WidgetSnapshot.Sheet) -> some View {
        let columns = shown.isAccessibilitySize ? 1 : 2
        let perColumn = shown >= .xLarge ? 2 : 3
        let rows = Array(earning(sheet).prefix(columns * perColumn))
        return VStack(alignment: .leading, spacing: 6) {
            SheetHeading(sheet: sheet, compact: false)
            HStack(alignment: .top, spacing: 16) {
                ForEach(0..<columns, id: \.self) { column in
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(rows.dropFirst(column * perColumn).prefix(perColumn)) { row in
                            if let query = row.query {
                                Link(destination: AppLink.answer(query).url) { SheetRow(row: row, compact: false) }
                            } else {
                                SheetRow(row: row, compact: false)
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL(AppLink.sheet.url)
    }
}

private struct SheetHeading: View {
    let sheet: WidgetSnapshot.Sheet
    let compact: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if compact {
                // The wordmark gives way whole to the quarter where both
                // don't fit. Fixed alternatives only (see WordFitName).
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        quarter.fixedSize()
                        Spacer(minLength: 4)
                        wordmark.fixedSize()
                    }
                    quarter.fixedSize()
                }
            } else {
                full
            }
            TearLine()
        }
    }

    private var quarter: some View {
        Text(sheet.quarter)
            .font(.caption2.weight(.bold))
            .foregroundStyle(Color("AccentColor"))
    }

    private var wordmark: some View {
        Text("earnrate")
            .font(.system(.caption2, design: .rounded, weight: .bold))
            .foregroundStyle(Color("AccentColor"))
            .accessibilityHidden(true)
    }

    // Gives way whole, never cut inside a word: the scope, then the
    // wordmark, then the quarter.
    private var full: some View {
        ViewThatFits(in: .horizontal) {
            heading(quarter: "\(sheet.quarter) · \(sheet.scope)", mark: true)
            heading(quarter: sheet.quarter, mark: true)
            heading(quarter: sheet.quarter, mark: false)
            Text(sheet.title)
                .font(.subheadline.bold())
                .lineLimit(1)
        }
    }

    private func heading(quarter: String, mark: Bool) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(sheet.title)
                .font(.subheadline.bold())
                .fixedSize()
            Text(quarter)
                .font(.caption2)
                .foregroundStyle(Color.inkSecondary)
                .fixedSize()
            Spacer(minLength: 4)
            if mark { wordmark.fixedSize() }
        }
    }
}

extension String {
    // The engine's figure for a card whose foreign fee outweighs what it
    // earns ("Costs 1%"): shown in the warning color, never a rate's accent.
    var isCost: Bool { hasPrefix("Costs ") }
}

// "Groceries ···· 4%" with the card under it, as on the pocket card. A row
// no card earns on (Costco without a Visa) has no figure, so no dots.
private struct SheetRow: View {
    let row: WidgetSnapshot.Row
    let compact: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            if row.rate.isEmpty {
                label
            } else {
                LedgerLine {
                    label
                } figure: {
                    Text(row.rate)
                        .font(.figure(.subheadline, weight: .semibold))
                        .foregroundStyle(row.rate.isCost ? Color.caution : Color("AccentColor"))
                }
            }
            // A name with a travel site gives up the card's picture, then
            // the site's issuer ("Freedom Flex · Travel"), and only then a
            // word of the card's name.
            ViewThatFits(in: .horizontal) {
                nameLine(art: true, whole: true, site: row.via)
                nameLine(art: row.via == nil, whole: true, site: row.via)
                nameLine(art: true, whole: true, site: row.viaShort ?? row.via)
                nameLine(art: row.via == nil, whole: true, site: row.viaShort ?? row.via)
                nameLine(art: true, whole: false, site: row.viaShort ?? row.via)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(row.via.map { "\(row.name), through \($0)" } ?? row.name)
        }
        .accessibilityElement(children: .combine)
    }

    // One name rule and one size for every row: no scaling here. The travel
    // site stays whole; past `whole`, the name gives way to it a word at a
    // time.
    private func nameLine(art: Bool, whole: Bool, site: String?) -> some View {
        HStack(spacing: 5) {
            if art, !compact, let drawing = row.art {
                CardDrawing(art: drawing)
                    .frame(width: 16)
            }
            if whole {
                Text(site.map { "\(row.short ?? row.name) · \($0)" } ?? row.short ?? row.name)
                    .lineLimit(1)
                    .fixedSize()
            } else {
                WordFitName([row.short ?? row.name], via: site)
            }
        }
        .font(.caption2)
        .foregroundStyle(Color.inkSecondary)
    }

    // A row of the medium widget is a Link, which tints a word left in the
    // default color.
    private var label: some View {
        Text(row.label)
            .font(.caption.weight(.semibold))
            .foregroundStyle(Color.primary)
            .lineLimit(1)
    }
}

// The Lock Screen's one card name on one line, or its narrow name where
// that doesn't fit: "Sapphire Preferred" for Chase Sapphire Preferred.
// VoiceOver says the whole name.
private struct CardName: View {
    let row: WidgetSnapshot.Row

    var body: some View {
        ViewThatFits(in: .horizontal) {
            Text(named(row.name))
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
            Text(named(row.short ?? row.name))
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
            Text(named(row.short ?? row.name, site: row.viaShort ?? row.via))
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
            WordFitName([row.short ?? row.name], via: row.viaShort ?? row.via)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(row.via.map { "\(row.name), through \($0)" } ?? row.name)
    }

    private func named(_ name: String, site: String? = nil) -> String {
        (site ?? row.via).map { "\(name) · \($0)" } ?? name
    }
}

// A card name on one line: the first of `names` that fits whole, else the
// last one given way a word at a time ("Marriott Bonvoy…"), never cut
// inside a word. A travel site after it stays whole.
struct WordFitName: View {
    let names: [String]
    var via: String?

    init(_ names: [String], via: String? = nil) {
        self.names = names
        self.via = via
    }

    // Longest first, never empty.
    private var candidates: [String] {
        let last = names.last ?? ""
        let words = last.split(separator: " ").map(String.init)
        let shorter = (1..<max(words.count, 1)).reversed().map { words.prefix($0).joined(separator: " ") + "…" }
        let all = names + shorter
        return all.isEmpty ? [""] : all
    }

    // ViewThatFits takes a fixed list of single views: a ForEach or an `if`
    // among its children trips a SwiftUI precondition once a stack asks it
    // for an alignment, which crashes the app. So the alternatives sit in
    // fixed slots, the longest names first, and the shortest always last.
    var body: some View {
        let all = candidates
        let slot = { (i: Int) in all[min(i, all.count - 1)] }
        ViewThatFits(in: .horizontal) {
            line(slot(0)).fixedSize(horizontal: true, vertical: false)
            line(slot(1)).fixedSize(horizontal: true, vertical: false)
            line(slot(2)).fixedSize(horizontal: true, vertical: false)
            line(slot(3)).fixedSize(horizontal: true, vertical: false)
            line(slot(4)).fixedSize(horizontal: true, vertical: false)
            line(all[all.count - 1]).minimumScaleFactor(0.5)
        }
    }

    private func line(_ name: String) -> some View {
        HStack(spacing: 0) {
            Text(name)
                .lineLimit(1)
            if let via {
                Text(" · \(via)")
                    .lineLimit(1)
                    .fixedSize()
                    .layoutPriority(1)
            }
        }
    }
}

// Before the app has written a sheet (it does on its first launch), or with
// no cards saved, when the engine says what to do instead.
private struct WaitingView: View {
    var text: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("earnrate")
                .font(.system(.headline, design: .rounded, weight: .bold))
                .foregroundStyle(Color("AccentColor"))
            Text(text ?? "Open earnrate to see your cheat sheet here.")
                .font(.caption)
                .foregroundStyle(Color.inkSecondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL(AppLink.sheet.url)
    }
}

// The inline widget's line, longest first: with the travel site, without
// it, the short name, then the short line a word at a time ("Dining ·
// Gold 4%…"), and last the purchase alone, so iOS never cuts inside a word.
enum InlineLines {
    static func of(_ row: WidgetSnapshot.Row) -> [String] {
        let short = row.shortLine ?? row.line
        let via = row.via.map { " · \($0)" } ?? ""
        let site = (row.viaShort ?? row.via).map { " · \($0)" } ?? ""
        var lines = [row.line + via, short + via, short + site, row.line, short]
        let words = short.split(separator: " ").map(String.init)
        let floor = row.label.split(separator: " ").count + 1
        if words.count > floor + 1 {
            for n in stride(from: words.count - 1, to: floor, by: -1) {
                lines.append(words.prefix(n).joined(separator: " ") + "…")
            }
        }
        lines.append(row.label)
        var seen = Set<String>()
        return lines.filter { seen.insert($0).inserted }
    }
}

// One purchase on the Lock Screen: "Groceries 4%" over the card, or in one
// line beside the clock.
struct PurchaseView: View {
    let row: WidgetSnapshot.Row?
    var empty: WidgetSnapshot.Empty? = nil
    // With Easy mode on, the saved rules' card in place of the row's.
    var easy: WidgetSnapshot.EasyPick? = nil
    let family: WidgetFamily

    var body: some View {
        Group {
            if let easy {
                EasyPurchaseView(pick: easy, family: family)
            } else if let row {
                switch family {
                case .accessoryInline:
                    // Fixed children only (see WordFitName).
                    let lines = InlineLines.of(row)
                    let slot = { (i: Int) in lines[min(i, lines.count - 1)] }
                    ViewThatFits(in: .horizontal) {
                        Text(slot(0)).fixedSize(horizontal: true, vertical: false)
                        Text(slot(1)).fixedSize(horizontal: true, vertical: false)
                        Text(slot(2)).fixedSize(horizontal: true, vertical: false)
                        Text(slot(3)).fixedSize(horizontal: true, vertical: false)
                        Text(slot(4)).fixedSize(horizontal: true, vertical: false)
                        Text(slot(5)).fixedSize(horizontal: true, vertical: false)
                        Text(slot(6)).fixedSize(horizontal: true, vertical: false)
                        Text(slot(7)).fixedSize(horizontal: true, vertical: false)
                        Text(lines[lines.count - 1])
                    }
                default:
                    VStack(alignment: .leading, spacing: 0) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(row.label)
                                .font(.headline)
                                .widgetAccentable()
                                .lineLimit(1)
                            Spacer(minLength: 4)
                            Text(row.rate)
                                .font(.figure(.headline))
                                .widgetAccentable()
                                .fixedSize()
                        }
                        CardName(row: row)
                            .font(.body)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    // As on the Home Screen: past the largest standard size
                    // the purchase and rate were cut to a letter ("G… 6…").
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .accessibilityElement(children: .combine)
                }
            } else if let empty {
                switch family {
                case .accessoryInline:
                    Text(empty.short)
                default:
                    VStack(alignment: .leading, spacing: 0) {
                        Text("earnrate")
                            .font(.headline)
                            .widgetAccentable()
                        Text(empty.short)
                            .font(.body)
                            .lineLimit(2)
                            .minimumScaleFactor(0.8)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .combine)
                }
            } else {
                Text("earnrate")
            }
        }
        .widgetURL(easy != nil ? AppLink.easy.url : row?.query.map { AppLink.answer($0).url } ?? AppLink.sheet.url)
    }
}

// One purchase with Easy mode on: the purchase and its card, no rate. A
// name that can't fit whole gives way to its short name, then to the
// prompt, never a cut one. Card names are hidden while redacted. Fixed
// alternatives only (see WordFitName).
private struct EasyPurchaseView: View {
    let pick: WidgetSnapshot.EasyPick
    let family: WidgetFamily

    var body: some View {
        switch pick {
        case .card(let row, let mode, let prompt):
            if family == .accessoryInline {
                ViewThatFits(in: .horizontal) {
                    Text("\(row.label) · \(row.name)").fixedSize(horizontal: true, vertical: false)
                    Text("\(row.label) · \(row.short)").fixedSize(horizontal: true, vertical: false)
                    Text(prompt.short)
                }
                .privacySensitive()
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    Text(row.label)
                        .font(.headline)
                        .widgetAccentable()
                        .lineLimit(1)
                    ViewThatFits(in: .horizontal) {
                        Text(row.name).fixedSize(horizontal: true, vertical: false)
                        Text(row.short).fixedSize(horizontal: true, vertical: false)
                        Text(row.short)
                            .dynamicTypeSize(...DynamicTypeSize.large)
                            .fixedSize(horizontal: true, vertical: false)
                        Text(prompt.short).lineLimit(1).minimumScaleFactor(0.8)
                    }
                    .font(.body)
                    .privacySensitive()
                    Text(mode)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                .accessibilityElement(children: .combine)
            }
        case .prompt(let prompt):
            if family == .accessoryInline {
                ViewThatFits(in: .horizontal) {
                    Text(prompt.inline ?? prompt.short).fixedSize(horizontal: true, vertical: false)
                    Text(prompt.short)
                }
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    Text(prompt.label ?? "earnrate")
                        .font(.headline)
                        .widgetAccentable()
                        .lineLimit(1)
                    Text(prompt.text)
                        .font(.body)
                        .lineLimit(2)
                        .minimumScaleFactor(0.8)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                .accessibilityElement(children: .combine)
            }
        }
    }
}
