import SwiftUI
import UIKit

// Add your deals, or Update your deals: each bank, its last page and the
// steps in Safari. Opened with `AppModel.showingDealsUpdate`.
struct DealsUpdateSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if let home = model.dealsHome {
                    DealsRoundPage(home: home, today: model.dealsToday)
                } else {
                    List {
                        if let trouble = model.dealsTrouble {
                            Section { DealsTroubleRow(line: trouble) }
                                .surfaceRows()
                        }
                    }
                    .cardBackdrop([])
                    .navigationTitle("Your deals")
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                SheetClose { dismiss() }
            }
        }
    }
}

private struct DealsRoundPage: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    let home: DealsScreen
    // Kept from when the sheet opened: the last bank's page would otherwise
    // turn a first time through into an update with every bank to do again.
    @State private var adding: Bool
    @State private var since: String
    @State private var picked: DealsBank?
    @State private var lost = false

    init(home: DealsScreen, today: String) {
        self.home = home
        _adding = State(initialValue: DealsRound.adding(home))
        _since = State(initialValue: today)
    }

    private var round: DealsRound {
        DealsRound(banks: home.banks, unread: model.deals.unread, adding: adding, picked: picked,
                   since: since, today: model.dealsToday)
    }

    var body: some View {
        let round = round
        List {
            Section {
                ForEach(round.rows) { row in
                    Button { picked = row.bank } label: { DealsBankRow(row: row) }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(row.mark == .next ? .isSelected : [])
                }
            }
            .surfaceRows()
            if let next = round.next {
                Section {
                    DealsSteps(bank: next.bank)
                } header: {
                    SectionTitle("In Safari")
                } footer: {
                    DealsPrivacy(isFirst: adding)
                }
                .surfaceRows()
            } else {
                DealsReminderAsk()
                Section {} footer: { DealsPrivacy(isFirst: false) }
            }
        }
        .listSectionSpacing(.compact)
        .contentMargins(.top, 0, for: .scrollContent)
        .cardBackdrop([])
        .navigationTitle(round.title)
        .animation(.default, value: round)
        .sensoryFeedback(.success, trigger: round.rows.count { $0.mark == .done }) { $0 < $1 }
        // A share arrived: on to the next bank.
        .onChange(of: model.deals.revision) { picked = nil }
        .sheetBar {
            if let next = round.next {
                Button(next.failed ? "Try \(next.name) again" : "Open \(next.name)") { BankPages.open(next.bank) }
                    .buttonStyle(SheetButtonStyle())
                if next.failed {
                    Button("Report a problem") { report(next) }
                        .buttonStyle(SheetChoiceStyle())
                } else {
                    Button("Can't find earnrate?") { lost = true }
                        .buttonStyle(SheetChoiceStyle())
                }
            } else {
                Button("See my deals", action: seeDeals)
                    .buttonStyle(SheetButtonStyle())
            }
        }
        .closedFromOutside($lost)
        .sheet(isPresented: $lost) { FindEarnrateSheet() }
        #if DEBUG
        .task {
            guard DealsFixture.launched?.screen == "sheet=help" else { return }
            try? await Task.sleep(for: .seconds(1))
            lost = true
        }
        #endif
    }

    private func seeDeals() {
        dismiss()
        if model.tab == .wallet, case .deals = model.walletPath.last { return }
        model.showWallet()
        model.walletPath.append(.deals())
    }

    private func report(_ row: DealsRound.Row) {
        guard let unread = model.dealsUnread(row.bank) else { return }
        let info = Bundle.main.infoDictionary
        let version = "\(info?["CFBundleShortVersionString"] as? String ?? "") (\(info?["CFBundleVersion"] as? String ?? ""))"
        guard let mail = DealsReport.email(row.name, unread, version: version) else { return }
        openURL(mail) { opened in
            // No mail app: the support page has the address.
            if !opened, let page = URL(string: "https://earnrate.dev/support") { openURL(page) }
        }
    }
}

private struct DealsBankRow: View {
    let row: DealsRound.Row
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Group {
            if size.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        CardArtView(art: row.card.art, width: 44)
                        Spacer(minLength: 8)
                        mark
                    }
                    names
                    note
                }
            } else {
                HStack(spacing: 12) {
                    CardArtView(art: row.card.art, width: 44)
                    names
                    Spacer(minLength: 4)
                    note
                    mark
                }
            }
        }
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityValue(row.mark == .done ? "Done" : "")
    }

    private var names: some View {
        VStack(alignment: .leading, spacing: 2) {
            WholeWords(row.name)
                .font(.headline)
            Text(row.detail)
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder private var note: some View {
        if let note = row.note {
            Text(note)
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
                .fixedSize()
        }
    }

    private var mark: some View {
        Group {
            switch row.mark {
            case .done: Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.positive)
            case .next: Image(systemName: "circle.inset.filled").foregroundStyle(Color.accentColor)
            case .waiting: Image(systemName: "circle").foregroundStyle(Color.inkTertiary)
            }
        }
        .font(.title2)
        .accessibilityHidden(true)
    }
}

// All of it the first time through, then only where the deals are.
private struct DealsPrivacy: View {
    let isFirst: Bool
    @ScaledMetric(relativeTo: .footnote) private var side: CGFloat = 18

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if isFirst {
                line("lock.fill", "You sign in with your bank. earnrate never sees your login.")
                line("eye.fill", "It only reads the page you share. It can't add deals or change anything.")
            }
            line("iphone", "Your deals stay on this iPhone.")
        }
        .font(.footnote)
    }

    private func line(_ symbol: String, _ words: LocalizedStringKey) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: symbol)
                .foregroundStyle(Color("AccentColor"))
                .frame(width: side)
                .accessibilityHidden(true)
            Text(words)
                .foregroundStyle(Color.primary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct DealsSteps: View {
    let bank: DealsBank

    var body: some View {
        switch bank {
        case .chase:
            DealsStep(number: 1) { Text("Sign in and go to Chase Offers") }
            share(from: 2)
        case .usbank:
            DealsStep(number: 1) {
                Text("Sign in. On your card, tap \(Image(systemName: "ellipsis")) then View rewards")
                    .accessibilityLabel("Sign in. On your card, tap More, then View rewards")
            }
            DealsStep(number: 2) { Text("Scroll down and tap View all deals") }
            share(from: 3)
        }
    }

    @ViewBuilder private func share(from number: Int) -> some View {
        DealsStep(number: number) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 8) {
                    Text("Tap Share")
                    KeyPicture(symbol: "square.and.arrow.up")
                }
                DealsStepNote("It may be in the menu by the address")
            }
        }
        DealsStep(number: number + 1) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 8) {
                    Text("Pick earnrate")
                    EarnrateIcon()
                }
                DealsStepNote("The first time, it's under More")
            }
        }
    }
}

private struct DealsStepNote: View {
    let words: LocalizedStringKey

    init(_ words: LocalizedStringKey) { self.words = words }

    var body: some View {
        Text(words)
            .font(.subheadline)
            .foregroundStyle(Color.inkSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

private struct DealsStep<Step: View>: View {
    let number: Int
    @ViewBuilder let step: Step

    var body: some View {
        Label {
            step.alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
        } icon: {
            Text(number, format: .number)
                .font(.footnote.weight(.bold))
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                .foregroundStyle(Color.onAccent)
                .frame(width: 24, height: 24)
                .background(Color("AccentColor"), in: Circle())
        }
        .accessibilityElement(children: .combine)
    }
}

// One of Safari's buttons, as drawn on its bar.
private struct KeyPicture: View {
    let symbol: String

    var body: some View {
        Image(systemName: symbol)
            .font(.footnote.weight(.semibold))
            .frame(minWidth: 30, minHeight: 26)
            .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
    }
}

// The app's icon, small, as the share row shows it.
private struct EarnrateIcon: View {
    @ScaledMetric private var side: CGFloat = 24

    var body: some View {
        let side = min(side, 44)
        ZStack(alignment: .topLeading) {
            RoundedRectangle(cornerRadius: side * 0.07)
                .strokeBorder(.white.opacity(0.5), lineWidth: 1)
                .frame(width: side * 0.56, height: side * 0.38)
                .offset(x: side * 0.27, y: side * 0.26)
            RoundedRectangle(cornerRadius: side * 0.06)
                .fill(.white)
                .frame(width: side * 0.55, height: side * 0.37)
                .offset(x: side * 0.19, y: side * 0.35)
        }
        .frame(width: side, height: side, alignment: .topLeading)
        .background(Color(red: 0.604, green: 0.314, blue: 0.125), in: RoundedRectangle(cornerRadius: side * 0.23, style: .continuous))
        .accessibilityHidden(true)
    }
}

// Update once a month?, until it's answered once either way.
private struct DealsReminderAsk: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @AppStorage("dealsReminderAnswered") private var answered = false
    @State private var pending = false
    @State private var justSet = false
    @State private var inSettings = false

    var body: some View {
        if !model.dealsRemind, !answered {
            Section {
                DealsAsk(symbol: "bell.fill", title: "Update once a month?", line: "Banks swap deals every few weeks.") {
                    Button(action: accept) {
                        Text(model.notificationsDenied ? "Open Settings" : "Remind me").frame(minHeight: 26)
                    }
                    .buttonStyle(AccentButtonStyle())
                    .disabled(pending)
                    DealsNotNow { withAnimation { answered = true } }
                        .disabled(pending)
                }
            }
            .surfaceRows()
            // Back from the Settings app, where they were just allowed.
            .onChange(of: model.notificationsAllowed) { _, allowed in
                if inSettings, allowed { accept() }
            }
        } else if justSet {
            Section {
                Text("You'll get a reminder once a month.")
            }
            .surfaceRows()
        }
    }

    private func accept() {
        if model.notificationsDenied {
            if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
                inSettings = true
                openURL(url)
            }
            return
        }
        inSettings = false
        pending = true
        Task {
            if await model.setDealsReminder(true) {
                justSet = true
                answered = true
            }
            pending = false
        }
    }
}

// earnrate isn't in the share sheet's row until it's added there, once.
private struct FindEarnrateSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        NavigationStack {
            List {
                Section { ShareRowPicture() }
                    .surfaceRows()
                Section {
                    DealsStep(number: 1) { Text("Swipe to the end and tap More") }
                    DealsStep(number: 2) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Scroll down and tap earnrate")
                            DealsStepNote("To keep it in the row, tap Edit, then \(Image(systemName: "plus.circle.fill"))")
                        }
                        .accessibilityLabel("Scroll down and tap earnrate. To keep it in the row, tap Edit, then add earnrate")
                    }
                }
                .surfaceRows()
            }
            .listSectionSpacing(.compact)
            .contentMargins(.top, 8, for: .scrollContent)
            .cardBackdrop([])
            .navigationTitle("Can't find earnrate?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                SheetClose { dismiss() }
            }
            .sheetBar {
                Button("OK") { dismiss() }
                    .buttonStyle(SheetButtonStyle())
            }
        }
        .presentationDetents(size.isAccessibilitySize ? [.large] : [.medium, .large])
        .presentationBackground(Color.canvas)
    }
}

// The share sheet's row of apps with More marked. Its text stays small, as a
// picture's does; the steps under it say the same.
private struct ShareRowPicture: View {
    private let apps = [("Messages", "message"), ("Mail", "envelope"), ("Notes", "note.text"), ("More", "ellipsis")]

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            ForEach(apps, id: \.0) { name, symbol in
                let marked = name == "More"
                VStack(spacing: 6) {
                    Image(systemName: symbol)
                        .font(.system(size: 22))
                        .foregroundStyle(Color.inkSecondary)
                        .frame(width: 54, height: 54)
                        .background(.fill.secondary, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                        .padding(4)
                        .overlay {
                            if marked {
                                RoundedRectangle(cornerRadius: 17, style: .continuous)
                                    .strokeBorder(Color("AccentColor"), lineWidth: 2.5)
                            }
                        }
                    Text(name)
                        .font(.caption.weight(marked ? .bold : .regular))
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity)
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
        .padding(.vertical, 6)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("The share sheet's row of apps, with More at its end marked")
        .accessibilityAddTraits(.isImage)
    }
}
