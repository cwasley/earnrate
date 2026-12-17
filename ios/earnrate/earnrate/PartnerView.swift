import SwiftUI

// Partner's cards: the names kept on this iPhone, the day they were kept,
// and Forget. Nothing here edits someone else's list: a new code or a list
// picked by hand replaces it, after a review.
struct PartnerView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let text: WhoPaysScreenText
    @State private var asking = false
    @State private var failed = false

    private var words: WhoPaysPartnerText { text.partner }

    var body: some View {
        List {
            switch model.partner.state {
            case .kept:
                if let check = model.partner.check, let cards = check.cards {
                    Section {
                        ForEach(cards) { CardListRow(card: $0) }
                    } footer: {
                        VStack(alignment: .leading, spacing: 4) {
                            if let saved = check.saved { Text(saved) }
                            Text(words.saved)
                        }
                        .foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                }
            case .locked:
                Section { Label(words.locked, systemImage: "lock") }.surfaceRows()
            case .invalid, .unsupported:
                Section { Label(words.outdated, systemImage: "exclamationmark.triangle") }.surfaceRows()
            case .failed:
                Section {
                    Label(words.unread, systemImage: "exclamationmark.triangle")
                    Button(model.home?.failed.retry ?? "") { Task { await model.loadPartner() } }
                }
                .surfaceRows()
            case .missing:
                EmptyView()
            }
            if model.partner.state != .missing {
                Section {
                    Button(words.forget, role: .destructive) { asking = true }
                        .destructiveText()
                }
                .surfaceRows()
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.canvas)
        .navigationTitle(text.sides.saved)
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog(words.forgetAsk, isPresented: $asking, titleVisibility: .visible) {
            Button(words.forget, role: .destructive) {
                if model.forgetPartner() { dismiss() } else { failed = true }
            }
            Button(words.cancel, role: .cancel) {}
        } message: {
            Text(words.forgetNote)
        }
        .alert(words.failed, isPresented: $failed) {}
    }
}

// Keep as partner: the names to keep and what keeping does, confirmed once.
// With a partner already kept, the lists now and new side by side, and
// Replace. Cancel leaves the kept list as it was.
struct PartnerKeepView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let text: WhoPaysScreenText
    let cards: [String]
    let kept: () -> Void
    @State private var rows: [CardRow]?
    @State private var saving = false
    @State private var failed = false

    private var words: WhoPaysPartnerText { text.partner }
    private var replacing: [CardRow]? {
        guard model.partner.state != .missing else { return nil }
        return model.partner.check?.cards ?? []
    }

    var body: some View {
        NavigationStack {
            List {
                if let old = replacing {
                    if !old.isEmpty {
                        Section(words.now) {
                            ForEach(old) { CardListRow(card: $0) }
                        }
                        .surfaceRows()
                    }
                    Section(words.next) { newRows }.surfaceRows()
                } else {
                    Section { newRows }.surfaceRows()
                }
                Section {
                    Button(replacing == nil ? words.keep : words.replace) { save() }
                        .buttonStyle(AccentButtonStyle())
                        .frame(maxWidth: .infinity)
                        .listRowBackground(Color.clear)
                        .disabled(saving || rows == nil)
                } header: {
                    Text(words.keepNote)
                        .font(.footnote)
                        .foregroundStyle(Color.inkSecondary)
                        .textCase(nil)
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.canvas)
            .navigationTitle(replacing == nil ? words.keep : words.replaceTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(words.cancel) { dismiss() }
                }
            }
            .alert(words.failed, isPresented: $failed) {}
        }
        .task {
            rows = try? await model.partnerRows(cards)
        }
    }

    @ViewBuilder private var newRows: some View {
        if let rows {
            ForEach(rows) { CardListRow(card: $0) }
        } else {
            ProgressView().frame(maxWidth: .infinity)
        }
    }

    private func save() {
        saving = true
        Task {
            let ok = await model.keepPartner(cards)
            saving = false
            if ok {
                kept()
                dismiss()
            } else {
                failed = true
            }
        }
    }
}
