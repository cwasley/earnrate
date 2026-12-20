import SwiftUI

// My wallet's Easy mode row: off, a tap opens the preview; on, the row opens
// the saved rules and Turn off beside it is its own button, so a tap on one
// never fires the other.
struct EasyWalletRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    let text: EasyWallet.Row
    var focus: AccessibilityFocusState<Bool>.Binding?
    @State private var failure: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            let layout = size.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
                : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
            layout {
                Button { model.walletPath.append(.easyMode) } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "rectangle.on.rectangle")
                            .font(.title3)
                            .foregroundStyle(.tint)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(text.title).font(.headline)
                            Text(text.subtitle)
                                .font(.subheadline)
                                .foregroundStyle(Color.inkSecondary)
                        }
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 4)
                        if text.turnOff == nil { RowChevron() }
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .tint(Color.accentColor)
                .foregroundStyle(Color.primary)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(text.spoken)
                .accessibilityAddTraits(.isButton)
                .accessibilityFocused(focus)
                if let turnOff = text.turnOff {
                    Button(turnOff) { turnOffEasy() }
                        .buttonStyle(.borderless)
                        .font(.subheadline.weight(.semibold))
                        .frame(minHeight: 44)
                        .fixedSize()
                }
            }
            if let failure {
                Text(failure)
                    .font(.footnote)
                    .foregroundStyle(Color.destructive)
            }
        }
    }

    private func turnOffEasy() {
        do {
            try model.turnOffEasy()
            failure = nil
            UIAccessibility.post(notification: .announcement, argument: "Easy mode is off")
        } catch {
            failure = error.localizedDescription
        }
    }
}

private extension View {
    @ViewBuilder func accessibilityFocused(_ focus: AccessibilityFocusState<Bool>.Binding?) -> some View {
        if let focus { accessibilityFocused(focus) } else { self }
    }
}

// The cheat sheet with Easy mode on: the two rules for U.S. purchases and
// the ordinary Abroad row in place of its rows and actions, and Full cheat
// sheet for every row, its pass and its picture.
struct EasySheetCard: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    let sheet: EasyWallet.Sheet

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                WholeWords(sheet.title)
                    .font(.title2.bold())
                Spacer(minLength: 8)
                Text(sheet.tag)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.tint)
                    .fixedSize()
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(sheet.spoken)
            .accessibilityAddTraits(.isHeader)
            Text(sheet.scope)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
                .padding(.top, 2)
                .accessibilityHidden(true)
            TearLine()
                .padding(.top, 12)
                .padding(.bottom, 4)
            ForEach(sheet.rules + [sheet.abroad].compactMap { $0 }, id: \.self) { rule in
                HStack(spacing: 12) {
                    CardArtView(art: rule.art, width: 36)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(rule.purchase).font(.body.weight(.medium))
                        Text(rule.card)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    if let cost = rule.cost {
                        Spacer(minLength: 8)
                        VStack(alignment: .trailing, spacing: 2) {
                            Text(cost).font(.subheadline.weight(.semibold))
                            if let fee = rule.fee {
                                Text(fee)
                                    .font(.caption)
                                    .foregroundStyle(Color.inkSecondary)
                            }
                        }
                        .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.vertical, 6)
                .accessibilityHidden(true)
            }
            TearLine()
                .padding(.vertical, 6)
            Button { model.walletPath.append(.fullSheet) } label: {
                HStack {
                    Text(sheet.full).font(.subheadline.weight(.semibold))
                    Spacer(minLength: 4)
                    RowChevron()
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
        }
        .padding(.horizontal, 18)
        .padding(.top, 18)
        .padding(.bottom, 6)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
    }
}

// The whole ordinary cheat sheet while Easy mode is on, with its usual
// answers, pass and picture. Back returns to the Easy sheet; the mode
// stays as it is.
struct FullSheetView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List {
            if let sheet = model.walletHome.sheet {
                Section {
                    PocketCard(title: sheet.title, subtitle: sheet.subtitle, rows: sheet.rows, notes: sheet.brandOnly ?? [],
                               open: { model.walletPath.append(.answer($0, personal: true)) },
                               travel: { model.walletPath.append(.travel) }, lifted: false)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 8, leading: 0, bottom: 8, trailing: 0))
                        .listRowSeparator(.hidden)
                    SheetActions(sheet: sheet)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 8, trailing: 0))
                        .listRowSeparator(.hidden)
                }
            }
        }
        .listSectionSpacing(.compact)
        .canvasList()
        .navigationTitle(model.walletHome.sheet?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
    }
}
