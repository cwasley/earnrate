import SwiftUI

// Partner's cards: the names kept on this iPhone, the day they were kept,
// the partner's name, and Forget. Nothing here edits someone else's list: a
// new code or a list picked by hand replaces it, after a review.
struct PartnerView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let start: WhoPaysScreenText
    @State private var named: WhoPaysScreenText?
    @State private var name: String
    @State private var asking = false
    @State private var failed = false

    init(text: WhoPaysScreenText, name: String?) {
        start = text
        _name = State(initialValue: name ?? "")
    }

    // The words with the name as it's kept now.
    private var text: WhoPaysScreenText { named ?? start }
    private var words: WhoPaysPartnerText { text.partner }

    // A Forget, or a list set aside meanwhile, leaves nothing to rename.
    private func rename() {
        guard model.partner.state.snapshot != nil, PersonName.clean(name) != model.partner.name else { return }
        if !model.renamePartner(name) { failed = true }
    }

    var body: some View {
        List {
            switch model.partner.state {
            case .kept:
                Section {
                    PersonNameField(label: text.names.label, placeholder: text.names.saved, name: $name, commit: rename)
                }
                .surfaceRows()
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
        .task(id: model.partner.name) {
            if let next = try? await model.whoPaysScreen() { named = next }
        }
    }
}

// A partner's or friend's name: optional, kept to this iPhone. What's typed
// is used once the field is left or Done is tapped, so an answer doesn't
// work out again on every letter.
struct PersonNameField: View {
    let label: String
    let placeholder: String
    @Binding var name: String
    let commit: () -> Void
    @FocusState private var focused: Bool
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Group {
            if size.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 4) {
                    Text(label).foregroundStyle(Color.inkSecondary).accessibilityHidden(true)
                    field
                }
            } else {
                HStack(spacing: 12) {
                    Text(label).foregroundStyle(Color.primary).fixedSize().accessibilityHidden(true)
                    field.multilineTextAlignment(.trailing)
                }
            }
        }
        .onChange(of: name) {
            if name.count > PersonName.limit { name = String(name.prefix(PersonName.limit)) }
        }
        .onChange(of: focused) {
            if !focused { commit() }
        }
        .onDisappear(perform: commit)
    }

    private var field: some View {
        TextField(label, text: $name, prompt: Text(placeholder).foregroundStyle(Color.inkSecondary.opacity(0.75)))
            .focused($focused)
            .textInputAutocapitalization(.words)
            .autocorrectionDisabled()
            .submitLabel(.done)
            .onSubmit(commit)
    }
}
