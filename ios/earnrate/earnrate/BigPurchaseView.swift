import SwiftUI

// A big purchase coming up: tap what it's for, or just how much and over
// how many months, and see which welcome offers it unlocks, as the site's
// /welcome-offers picker ranks them. Offers the person likely can't get
// are left out, and a row under the count says which; an event also says
// where its purchases code.
// Nothing tapped here is saved.
struct BigPurchaseView: View {
    @Environment(AppModel.self) private var model
    @State private var pick = BigPurchasePick()
    @State private var screen: BigPurchase?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var waiting = false
    @State private var refusal: String?

    private struct Key: Equatable {
        let pick: BigPurchasePick
        let revision: Int
        let attempt: Int
    }

    var body: some View {
        Group {
            if let failure {
                LoadFailed(title: model.home?.failed.answer ?? "", message: failure) {
                    self.failure = nil
                    attempt += 1
                }
            } else if let screen {
                list(screen)
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .featureTitle(screen?.title ?? model.home?.titles.bigPurchase ?? "")
        .task(id: Key(pick: pick, revision: model.revision, attempt: attempt)) {
            if let ready = model.cachedBigPurchase(pick) {
                screen = ready
                failure = nil
                waiting = false
                return
            }
            await slowAnswer($waiting) {
                try await model.bigPurchase(pick)
            } landed: {
                switch $0 {
                case .success(let ready):
                    screen = ready
                    failure = nil
                case .failure(let error): failure = error.localizedDescription
                }
            }
        }
        .speaksWait(waiting, done: failure == nil ? screen.map { $0.prompt ?? $0.count ?? $0.empty ?? "" } : nil)
        .sensoryFeedback(.selection, trigger: pick)
        .refusalAlert($refusal)
    }

    private func list(_ s: BigPurchase) -> some View {
        List {
            Section {
                Text(s.lead)
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
                choices(s.eventsLabel) {
                    ForEach(s.events) { e in
                        Chip(label: e.label, on: pick.event == e.id) {
                            pick.event = pick.event == e.id ? nil : e.id
                            pick.all = false
                        }
                    }
                }
                choices(s.amountLabel) {
                    ForEach(s.amounts) { a in
                        Chip(label: a.label, on: pick.amount == a.value) {
                            pick.amount = pick.amount == a.value ? nil : a.value
                            pick.all = false
                        }
                    }
                }
                choices(s.monthsLabel) {
                    ForEach(s.months) { m in
                        Chip(label: m.label, on: pick.months.map { $0 == m.value } ?? m.on) {
                            pick.months = m.value
                            pick.all = false
                        }
                    }
                }
                FlowLayout {
                    ForEach(s.kinds) { k in
                        Chip(label: k.label, on: pick.business == (k.id == "business")) {
                            pick.business = k.id == "business"
                            pick.all = false
                        }
                    }
                }
            }
            .surfaceRows()

            Section {
                if let prompt = s.prompt {
                    Text(prompt)
                        .foregroundStyle(Color.inkSecondary)
                }
                if let empty = s.empty {
                    Text(empty)
                }
                if let count = s.count {
                    Text(count)
                        .font(.subheadline.weight(.semibold))
                }
                if let title = s.leftOutTitle, let leftOut = s.leftOut {
                    DisclosureGroup(title) {
                        Text(leftOut)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    .font(.subheadline)
                }
                ForEach(s.rows) { row in
                    BigPurchaseRowView(row: row, refusal: $refusal)
                }
                if let more = s.moreLabel {
                    Button(more) { pick.all = true }
                }
            }
            .surfaceRows()
            .dimmedWhile(waiting)

            if s.prompt == nil {
                Section {
                    AssumesDisclosure(title: s.assumesTitle, lines: [s.assumes, s.mayDiffer])
                }
                .surfaceRows()
            }

            if let event = s.event {
                Section {
                    Text(event.answer)
                        .font(.subheadline)
                    ForEach(event.rows) { row in
                        CodingRowView(row: row)
                    }
                } header: {
                    Text(event.codesTitle).foregroundStyle(Color.inkSecondary)
                } footer: {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(event.notes, id: \.self) { Text($0) }
                    }
                    .font(.caption)
                    .foregroundStyle(Color.inkSecondary)
                    .padding(.top, 4)
                }
                .surfaceRows()
            }
        }
        .listSectionSpacing(.compact)
        .cardBackdrop([])
    }

    private func choices<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label)
                .font(.subheadline.weight(.semibold))
                .accessibilityAddTraits(.isHeader)
            FlowLayout {
                content()
            }
        }
        .padding(.vertical, 2)
    }
}

// What's tapped on the screen, sent to the engine as it is.
struct BigPurchasePick: Hashable {
    var event: String?
    var amount: Int?
    var months: Int?
    var business = false
    var all = false

    var fields: [String: Any] {
        [
            "event": orNull(event),
            "amount": orNull(amount),
            "months": orNull(months),
            "business": business,
            "all": all,
        ]
    }

    var key: String {
        "big|\(event ?? "")|\(amount.map(String.init) ?? "")|\(months.map(String.init) ?? "")|\(business)|\(all)"
    }
}

// One unlocked offer: the card, the bonus less the first year's fee, its
// terms and worth, and a repeat-bonus note with its month to ask for.
private struct BigPurchaseRowView: View {
    let row: BigPurchase.Row
    @Binding var refusal: String?
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            RowLink(value: Route.card(row.card.id)) {
                line
            }
            if let note = row.note {
                Text(note)
                    .font(.footnote)
                    .foregroundStyle(Color.caution)
            }
            if let ask = row.ask {
                AskField(ask: ask, refusal: $refusal)
            }
        }
        .padding(.vertical, 2)
    }

    private var line: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        return layout {
            CardArtView(art: row.card.art, width: 44)
                .padding(.top, 2)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    WholeWords(row.card.shortName, narrow: row.card.narrowName)
                        .font(.body.weight(.semibold))
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 4)
                    Text(row.value)
                        .font(.body.weight(.semibold))
                        .foregroundStyle(.tint)
                        .fixedSize()
                }
                Text(row.terms)
                    .font(.subheadline)
                Text(row.worth)
                    .font(.caption)
                    .foregroundStyle(Color.inkSecondary)
                if let membership = row.membership {
                    Text(membership)
                        .font(.caption)
                        .foregroundStyle(Color.caution)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

// One of the event's purchases: what it counts as, and the card that earns
// the most there.
private struct CodingRowView: View {
    let row: BigPurchase.Event.Row

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(row.label)
                .font(.subheadline.weight(.semibold))
            Text([row.codes, [row.card, row.rate].compactMap { $0 }.joined(separator: " ")]
                .filter { !$0.isEmpty }
                .joined(separator: " · "))
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
        }
        .accessibilityElement(children: .combine)
    }
}
