import SwiftUI

// Day one: a card's credits to set up, one tap at a time, and its welcome
// bonus. A held card's answers save as they're given; a preview of a card
// not held saves nothing until Add to My wallet.
struct DayOneView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var size
    let id: String
    @State var preview: Bool

    @State private var screen: DayOneScreen?
    @State private var failure: String?
    @State private var refusal: String?
    @State private var open: DayOneCredit?
    @State private var howOpen = false
    @State private var adding = false
    @AccessibilityFocusState private var focused: String?
    @State private var debugOpened = false

    var body: some View {
        Group {
            if let screen {
                content(screen)
            } else if let failure {
                LoadFailed(title: "Couldn't open Day one", message: failure) { Task { await load() } }
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color.canvas.ignoresSafeArea())
            }
        }
        .featureTitle(screen?.title ?? (preview ? model.home?.titles.dayOnePreview : model.home?.titles.dayOne) ?? "")
        .task(id: "\(model.revision)|\(preview)") {
            await load()
            #if DEBUG
            if !debugOpened, let detail = model.screenshotDetail,
               let credit = detail.split(separator: "#").first(where: { $0.hasPrefix("credit=") })?.dropFirst(7) {
                debugOpened = true
                open = screen.flatMap { s in (s.pending + s.reviewed).first { $0.id == credit } }
            }
            #endif
        }
        .refusalAlert($refusal)
        .closedFromOutside($open)
        .sheet(item: $open) { credit in
            DayOneCreditSheet(credit: credit, card: screen?.card?.shortName ?? "", preview: preview) { answer in
                await answerCredit(credit, answer)
            }
            .tint(Color("AccentColor"))
        }
    }

    private func load() async {
        let revision = model.revision
        do {
            let next = try await model.dayOneScreen(id, preview: preview)
            guard revision == model.revision else { return }
            screen = next
            failure = nil
        } catch {
            guard revision == model.revision else { return }
            failure = error.localizedDescription
        }
    }

    // The saved answer and the screen worked out again, or the engine's
    // reason; focus goes back to the credit's tile.
    private func answerCredit(_ credit: DayOneCredit, _ answer: String) async -> String? {
        let error = await model.dayOneCredit(id, credit: credit.id, answer: answer, was: credit.answer)
        if error == nil {
            await load()
            focused = credit.id
        }
        return error
    }

    private func content(_ screen: DayOneScreen) -> some View {
        List {
            Section {
                header(screen)
            }
            .surfaceRows()

            if let message = screen.message {
                Section {
                    Text(message).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
            }

            if !screen.pending.isEmpty {
                tiles(screen.pendingTitle, screen.pending, footnote: screen.footnote, reminderCredit: screen.reminderCredit)
            }
            if !screen.reviewed.isEmpty {
                tiles(screen.reviewedTitle, screen.reviewed, footnote: screen.pending.isEmpty ? screen.footnote : nil)
            }

            if let bonus = screen.bonus {
                Section {
                    RowLink(value: .dayOneOffer(id, preview: preview)) {
                        HStack(spacing: 12) {
                            mark(bonus.done)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(bonus.title).font(.headline)
                                Text(bonus.line)
                                    .font(.subheadline)
                                    .foregroundStyle(Color.inkSecondary)
                            }
                            .fixedSize(horizontal: false, vertical: true)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                .surfaceRows()
            }

            if let how = screen.how, !how.lines.isEmpty {
                Section {
                    DisclosureGroup(how.title, isExpanded: $howOpen) {
                        ForEach(how.lines, id: \.self) { line in
                            Text(line)
                                .font(.subheadline)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                }
                .surfaceRows()
            }

            Section {
                VStack(spacing: 14) {
                    if let add = screen.add {
                        Button {
                            Task { await addCard() }
                        } label: {
                            Text(add).frame(maxWidth: .infinity)
                        }
                        .buttonStyle(AccentButtonStyle())
                        .disabled(adding)
                    }
                    Button(screen.done) { dismiss() }
                        .font(.body.weight(.semibold))
                        .frame(minHeight: 44)
                }
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
            } footer: {
                if let privacy = screen.privacy {
                    Text(privacy)
                        .foregroundStyle(Color.inkSecondary)
                        .frame(maxWidth: .infinity)
                        .multilineTextAlignment(.center)
                        .endsList()
                }
            }
        }
        .canvasList()
    }

    @ViewBuilder
    private func header(_ screen: DayOneScreen) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if let preview = screen.preview {
                Text(preview)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.tint)
            }
            let layout = size.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
                : AnyLayout(HStackLayout(spacing: 14))
            layout {
                if let card = screen.card {
                    CardArtView(art: card.art, width: 64)
                }
                VStack(alignment: .leading, spacing: 4) {
                    if let card = screen.card {
                        WholeWords(card.shortName, narrow: card.narrowName)
                            .font(.headline)
                            .accessibilityAddTraits(.isHeader)
                    }
                    if let progress = screen.progress, screen.preview == nil {
                        Text(progress.text)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            if let progress = screen.progress, progress.total > 0, screen.preview == nil {
                ProgressView(value: Double(progress.done), total: Double(progress.total))
                    .accessibilityLabel(progress.text)
                    .accessibilityValue("")
            }
            if let headline = screen.headline {
                Text(headline)
                    .font(.title3.bold())
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 6)
    }

    private func tiles(_ title: String, _ credits: [DayOneCredit], footnote: String?, reminderCredit: String? = nil) -> some View {
        Section {
            let columns = size.isAccessibilitySize
                ? [GridItem(.flexible())]
                : [GridItem(.flexible(), spacing: 12, alignment: .top), GridItem(.flexible(), spacing: 12, alignment: .top)]
            LazyVGrid(columns: columns, alignment: .leading, spacing: 12) {
                ForEach(credits) { credit in
                    Button { open = credit } label: { tile(credit) }
                        .buttonStyle(.plain)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(credit.spoken)
                        .accessibilityAddTraits(.isButton)
                        .accessibilityFocused($focused, equals: credit.id)
                        .offerAnchor(credit.id == reminderCredit ? .dayOne(id, credit.id) : nil,
                                     current: model.showsDayOneNotificationOffer && !preview && open == nil)
                }
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
            if let reminderCredit, model.showsNotificationOffer(.dayOne(id, reminderCredit)) {
                NotificationOfferRow(placement: .dayOne(id, reminderCredit))
                    .listRowBackground(Color.surface)
            }
        } header: {
            SectionTitle(title)
        } footer: {
            if let footnote {
                Text(footnote).foregroundStyle(Color.inkSecondary)
            }
        }
    }

    private func tile(_ credit: DayOneCredit) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .top) {
                Text(credit.amount).font(.title2.bold())
                Spacer(minLength: 6)
                mark(credit.answer != nil && credit.answer != .skipped, skipped: credit.answer == .skipped)
            }
            Text(credit.name).font(.headline)
            Text(credit.term)
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
            Text(credit.state ?? credit.action)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(credit.state == nil ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.inkSecondary))
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .topLeading)
        .padding(14)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .contentShape(Rectangle())
    }

    private func mark(_ done: Bool, skipped: Bool = false) -> some View {
        Image(systemName: done ? "checkmark.circle.fill" : skipped ? "minus.circle" : "circle")
            .font(.title3)
            .foregroundStyle(done ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.inkSecondary))
            .accessibilityHidden(true)
    }

    private func addCard() async {
        adding = true
        defer { adding = false }
        if let error = await model.add(id) {
            refusal = error
        } else {
            preview = false
        }
    }
}

