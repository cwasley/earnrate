import SwiftUI

// What an earnrate.dev link opened: cards moved from the site, or a cheat
// sheet someone sent. Any website can link here naming any cards, so
// nothing is added until a button here is tapped.
struct IncomingLinkView: View {
    let link: IncomingLink

    var body: some View {
        switch link {
        case .move(let fragment): MoveSheet(fragment: fragment)
        case .sheet(let fragment): SentSheetView(fragment: fragment)
        case .restore(let copy, let phone): RestoreSheet(copy: copy, phone: phone)
        case .whoPays(let guest): WhoPaysView(guest: guest)
        }
    }
}

private struct MoveSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let fragment: String
    @State private var offer: MoveOffer?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var saving = false
    @State private var replacing = false
    @State private var error: String?
    @State private var finished = 0

    var body: some View {
        NavigationStack {
            Group {
                if let offer, offer.ok, let cards = offer.cards {
                    List {
                        Section {
                            ForEach(cards) { card in
                                HStack(spacing: 12) {
                                    CardListRow(card: card)
                                        .opacity(card.held ? 0.5 : 1)
                                    if card.held {
                                        Spacer(minLength: 4)
                                        Text(offer.held ?? "")
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(Color.inkSecondary)
                                    }
                                }
                                .accessibilityElement(children: .combine)
                                .surfaceRows()
                            }
                        } header: {
                            Text(offer.title)
                                .font(.title2.bold())
                                .foregroundStyle(Color.primary)
                                .textCase(nil)
                                .padding(.bottom, 4)
                        } footer: {
                            if let unknown = offer.unknown { Text(unknown).foregroundStyle(Color.inkSecondary) }
                        }
                    }
                    .scrollContentBackground(.hidden)
                    .background(Color.canvas)
                    .safeAreaInset(edge: .bottom) { buttons(offer) }
                } else if let offer {
                    Refused(title: offer.title, message: offer.message, close: offer.close) { dismiss() }
                } else if let failure {
                    LoadFailed(title: model.home?.failed.link ?? "", message: failure) {
                        self.failure = nil
                        attempt += 1
                    }
                    .background(Color.canvas)
                } else {
                    ProgressView()
                }
            }
            .toolbar {
                // A refused link has its own OK.
                if offer?.ok != false {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(offer?.cancel ?? "Cancel", systemImage: "xmark") { dismiss() }
                            .disabled(saving)
                    }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
        }
        .task(id: attempt) {
            do {
                offer = try await model.moveOffer(fragment)
            } catch {
                failure = error.localizedDescription
            }
        }
        .alert(error ?? "", isPresented: Binding { error != nil } set: { if !$0 { error = nil } }) {}
        .sensoryFeedback(.success, trigger: finished)
        .interactiveDismissDisabled(saving)
    }

    private func buttons(_ offer: MoveOffer) -> some View {
        VStack(spacing: 10) {
            if let add = offer.add {
                Button { save(replace: false) } label: {
                    Text(add)
                        .font(.headline)
                        .foregroundStyle(Color.onAccent)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.glassProminent)
            }
            if let replace = offer.replace {
                Button(role: .destructive) {
                    if offer.confirmReplace == nil { save(replace: true) } else { replacing = true }
                } label: {
                    Text(replace)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.glass)
                .destructiveText()
                // On the button, so the question points at it.
                .confirmationDialog(offer.confirmReplace?.title ?? "", isPresented: $replacing, titleVisibility: .visible) {
                    if let ask = offer.confirmReplace {
                        Button(ask.replace, role: .destructive) { save(replace: true) }
                        Button(offer.cancel ?? "Cancel", role: .cancel) {}
                    }
                } message: {
                    if let ask = offer.confirmReplace { Text(ask.message) }
                }
            }
        }
        .disabled(saving)
        .padding(.horizontal, 24)
        .padding(.bottom, 8)
    }

    private func save(replace: Bool) {
        saving = true
        Task {
            let failed = await model.applyMove(fragment, replace: replace)
            saving = false
            if let failed {
                error = failed
                return
            }
            finished += 1
            model.showWallet()
            dismiss()
        }
    }
}

// Welcome back: the wallet's copy in iCloud, after a reinstall. One tap
// answers it, so it can't be swiped away; until it's answered, it comes back
// the next time the app opens.
private struct RestoreSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let copy: String
    let phone: String?
    @State private var offer: RestoreOffer?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var saving = false
    @State private var replacing = false
    @State private var startingFresh = false
    @State private var error: String?
    @State private var finished = 0

    var body: some View {
        NavigationStack {
            Group {
                if let offer, let cards = offer.cards {
                    List {
                        Section {
                            ForEach(cards) { card in
                                HStack(spacing: 12) {
                                    CardListRow(card: card)
                                        .opacity(card.held ? 0.5 : 1)
                                    if card.held {
                                        Spacer(minLength: 4)
                                        Text(offer.held ?? "")
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(Color.inkSecondary)
                                    }
                                }
                                .accessibilityElement(children: .combine)
                                .surfaceRows()
                            }
                        } header: {
                            VStack(alignment: .leading, spacing: 6) {
                                Text(offer.title ?? "")
                                    .font(.title2.bold())
                                    .foregroundStyle(Color.primary)
                                    .accessibilityAddTraits(.isHeader)
                                if let message = offer.message {
                                    Text(message)
                                        .font(.body)
                                        .foregroundStyle(Color.inkSecondary)
                                }
                            }
                            .textCase(nil)
                            .padding(.bottom, 4)
                        } footer: {
                            VStack(alignment: .leading, spacing: 6) {
                                if let also = offer.also { Text(also) }
                                if let unknown = offer.unknown { Text(unknown) }
                            }
                            .foregroundStyle(Color.inkSecondary)
                        }
                    }
                    .scrollContentBackground(.hidden)
                    .background(Color.canvas)
                    .safeAreaInset(edge: .bottom) { buttons(offer) }
                } else if let failure {
                    LoadFailed(title: model.home?.failed.link ?? "", message: failure) {
                        self.failure = nil
                        attempt += 1
                    }
                    .background(Color.canvas)
                } else {
                    ProgressView()
                }
            }
            .navigationBarTitleDisplayMode(.inline)
        }
        .task(id: attempt) {
            do {
                let found = try await model.restoreOffer(copy, phone: phone)
                if found.kind == "offer" {
                    offer = found
                    #if DEBUG
                    if model.screenshotDetail == "keep" { startingFresh = true }
                    #endif
                } else {
                    dismiss()
                }
            } catch {
                failure = error.localizedDescription
            }
        }
        .alert(error ?? "", isPresented: Binding { error != nil } set: { if !$0 { error = nil } }) {}
        .sensoryFeedback(.success, trigger: finished)
        .interactiveDismissDisabled(failure == nil)
    }

    private func buttons(_ offer: RestoreOffer) -> some View {
        VStack(spacing: 10) {
            ForEach([offer.restore.map { ("restore", $0) }, offer.add.map { ("add", $0) }].compactMap { $0 }, id: \.0) { mode, label in
                Button { save(mode) } label: {
                    Text(label)
                        .font(.headline)
                        .foregroundStyle(Color.onAccent)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.glassProminent)
            }
            if let replace = offer.replace {
                Button(role: .destructive) {
                    if offer.confirmReplace == nil { save("replace") } else { replacing = true }
                } label: {
                    Text(replace)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.glass)
                .destructiveText()
                .confirmationDialog(offer.confirmReplace?.title ?? "", isPresented: $replacing, titleVisibility: .visible) {
                    if let ask = offer.confirmReplace {
                        Button(ask.replace, role: .destructive) { save("replace") }
                        Button(offer.cancel ?? "Cancel", role: .cancel) {}
                    }
                } message: {
                    if let ask = offer.confirmReplace { Text(ask.message) }
                }
            }
            if let fresh = offer.fresh {
                Button {
                    if offer.confirmFresh == nil { startFresh() } else { startingFresh = true }
                } label: {
                    Text(fresh)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.glass)
                .confirmationDialog(offer.confirmFresh?.title ?? "", isPresented: $startingFresh, titleVisibility: .visible) {
                    if let ask = offer.confirmFresh {
                        Button(ask.fresh, role: .destructive) { startFresh() }
                        Button(offer.cancel ?? "Cancel", role: .cancel) {}
                    }
                } message: {
                    if let ask = offer.confirmFresh { Text(ask.message) }
                }
            }
        }
        .disabled(saving)
        .padding(.horizontal, 24)
        .padding(.top, 12)
        .padding(.bottom, 8)
        // Solid under three buttons: the cards scrolling behind glass made
        // their labels hard to read.
        .background(Color.canvas.ignoresSafeArea(edges: .bottom))
    }

    private func startFresh() {
        Task { await model.keepWithoutCopy() }
        dismiss()
    }

    private func save(_ mode: String) {
        saving = true
        Task {
            let failed = await model.restoreCopy(copy, mode: mode)
            saving = false
            if let failed {
                error = failed
                return
            }
            finished += 1
            model.showWallet()
            dismiss()
        }
    }
}

private struct SentSheetView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let fragment: String
    @State private var sheet: SentSheet?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var asking = false
    @State private var saving = false
    @State private var error: String?
    @State private var finished = 0

    var body: some View {
        NavigationStack {
            Group {
                if let sheet, sheet.ok, let rows = sheet.rows {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 12) {
                            PocketCard(title: sheet.title, subtitle: sheet.subtitle ?? "", rows: rows) { _ in }
                            if let old = sheet.old {
                                Text(old)
                                    .font(.footnote)
                                    .foregroundStyle(Color.inkSecondary)
                                    .padding(.horizontal, 6)
                            }
                        }
                        .padding(16)
                    }
                    .background(Color.canvas)
                    .safeAreaInset(edge: .bottom) {
                        if let add = sheet.add {
                            Button { asking = true } label: {
                                Text(add)
                                    .font(.headline)
                                    .foregroundStyle(Color.onAccent)
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 6)
                            }
                            .buttonStyle(.glassProminent)
                            .disabled(saving)
                            .padding(.horizontal, 24)
                            .padding(.bottom, 8)
                        }
                    }
                    .confirmationDialog(sheet.ask ?? "", isPresented: $asking, titleVisibility: .visible) {
                        Button(sheet.confirm ?? "Add") { add(sheet.cards ?? []) }
                        Button(sheet.cancel ?? "Cancel", role: .cancel) {}
                    }
                } else if let sheet {
                    Refused(title: sheet.title, message: sheet.message, close: sheet.close) { dismiss() }
                } else if let failure {
                    LoadFailed(title: model.home?.failed.link ?? "", message: failure) {
                        self.failure = nil
                        attempt += 1
                    }
                    .background(Color.canvas)
                } else {
                    ProgressView()
                }
            }
            .toolbar {
                if sheet?.ok != false {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close", systemImage: "xmark") { dismiss() }
                    }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
        }
        .task(id: attempt) {
            do {
                sheet = try await model.sentSheet(fragment)
            } catch {
                failure = error.localizedDescription
            }
        }
        .alert(error ?? "", isPresented: Binding { error != nil } set: { if !$0 { error = nil } }) {}
        .sensoryFeedback(.success, trigger: finished)
    }

    private func add(_ cards: [CardRow]) {
        saving = true
        Task {
            let failed = await model.addCards(cards.filter { !$0.held }.map(\.id))
            saving = false
            if let failed {
                error = failed
                return
            }
            finished += 1
            model.showWallet()
            dismiss()
        }
    }
}

private struct Refused: View {
    let title: String
    let message: String?
    let close: String?
    let done: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label(title, systemImage: "link")
        } description: {
            if let message { Text(message).foregroundStyle(Color.inkSecondary) }
        } actions: {
            Button(close ?? "OK", action: done)
                .buttonStyle(.glass)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.canvas)
    }
}
