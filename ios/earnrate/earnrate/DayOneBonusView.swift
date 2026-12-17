import SwiftUI

// Day one's welcome bonus: the published offer and the person's own terms
// apart, whether typical spending reaches it in time, and the plan. Nothing
// here writes; Confirm my offer and Enter my own offer open the editor,
// whose Save and track is the one save.
struct DayOneBonusView: View {
    @Environment(AppModel.self) private var model
    let id: String
    let preview: Bool

    @State private var offer: DayOneOffer?
    @State private var failure: String?
    // A picked opening day, before any save: a held card's, or the
    // preview's hypothetical one.
    @State private var opened: String?
    @State private var pickingOpened = false
    @State private var editing: DayOneOffer.Editor?
    @State private var billsOpen = false
    @State private var howOpen = false

    var body: some View {
        Group {
            if let offer {
                content(offer)
            } else if let failure {
                LoadFailed(title: "Couldn't open the welcome bonus", message: failure) { Task { await load() } }
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color.canvas.ignoresSafeArea())
            }
        }
        .navigationTitle(offer?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: "\(model.revision)|\(opened ?? "")") {
            await load()
            #if DEBUG
            if editing == nil, model.screenshotDetail?.contains("editor") == true, let editor = offer?.editor {
                model.screenshotDetail = nil
                editing = editor
            }
            #endif
        }
        .closedFromOutside($editing)
        .sheet(item: Binding(get: { editing.map(EditorItem.init) }, set: { if $0 == nil { editing = nil } })) { item in
            DayOneOfferView(id: id, start: item.editor) { editing = nil }
                .tint(Color("AccentColor"))
        }
        .closedFromOutside($pickingOpened)
        .sheet(isPresented: $pickingOpened) {
            OpenedDaySheet(label: offer?.opened?.label ?? "", day: Day.date(opened ?? offer?.editor?.draft.opened) ?? .now) { day in
                pickingOpened = false
                opened = Day.text(day)
            }
            .presentationDetents([.large])
            .presentationBackground(Color.canvas)
        }
    }

    // A tracked bonus keeps its own opening day, so a day picked here would
    // change nothing: My offer edits it.
    static func picksOpened(_ offer: DayOneOffer) -> Bool { offer.editor?.savedBonus == nil }

    private func load() async {
        let revision = model.revision
        do {
            let next = try await model.dayOneOffer(id, preview: preview, opened: opened)
            guard revision == model.revision else { return }
            offer = next
            failure = nil
        } catch {
            guard revision == model.revision else { return }
            failure = error.localizedDescription
        }
    }

    private func content(_ offer: DayOneOffer) -> some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    if let preview = offer.preview {
                        Text(preview)
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.tint)
                    }
                    if let card = offer.card {
                        Text(card.shortName).font(.headline)
                    }
                    if let saved = offer.saved {
                        Text(saved.reward).font(.title.bold())
                        Text(saved.terms)
                    } else if let published = offer.published {
                        Text(published.reward).font(.title.bold())
                        Text(published.terms)
                    }
                    if let published = offer.published, offer.saved != nil {
                        Text("\(published.reward) · \(published.terms)")
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    if let varies = offer.published?.varies, offer.saved == nil {
                        Text(varies)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    if let none = offer.noPublished ?? offer.message {
                        Text(none).foregroundStyle(Color.inkSecondary)
                    }
                    if let status = offer.status {
                        Text(status)
                            .font(.subheadline.weight(.semibold))
                            .padding(.top, 2)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .padding(.vertical, 4)
                .accessibilityElement(children: .combine)
                if let day = offer.opened {
                    Button { pickingOpened = true } label: {
                        LabeledContent(day.label) {
                            Text(day.value ?? "Add").foregroundStyle(.tint)
                        }
                    }
                    .foregroundStyle(Color.primary)
                    .disabled(!Self.picksOpened(offer))
                }
                if let enter = offer.enter, let editor = offer.editor {
                    Button { editing = editor } label: {
                        HStack {
                            Text(enter).foregroundStyle(.tint)
                            Spacer(minLength: 4)
                            RowChevron()
                        }
                    }
                }
            }
            .surfaceRows()

            if let question = offer.question, !offer.scenarios.isEmpty {
                Section {
                    ForEach(offer.scenarios, id: \.title) { ScenarioRow(scenario: $0) }
                } header: {
                    SectionTitle(question)
                }
                .surfaceRows()
            }

            if let plan = offer.plan {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(plan.pace).font(.title2.bold())
                        Text(plan.line)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityElement(children: .combine)
                } header: {
                    SectionTitle(plan.title)
                }
                .surfaceRows()
            }

            if let bills = offer.bills {
                Section {
                    DisclosureGroup(bills.title, isExpanded: $billsOpen) {
                        Text(bills.line)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                        ForEach(bills.rows, id: \.label) { row in
                            LabeledContent(row.label, value: row.value)
                        }
                    }
                }
                .surfaceRows()
            }

            if !offer.how.sections.isEmpty {
                Section {
                    DisclosureGroup(offer.how.title, isExpanded: $howOpen) {
                        ForEach(offer.how.sections, id: \.title) { section in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(section.title).font(.subheadline.weight(.semibold))
                                Text(section.text)
                                    .font(.subheadline)
                                    .foregroundStyle(Color.inkSecondary)
                            }
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
                .surfaceRows()
            }

            if let confirm = offer.confirm, let editor = offer.editor {
                Section {
                    Button { editing = editor } label: {
                        Text(confirm).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(AccentButtonStyle())
                    .listRowBackground(Color.clear)
                    .endsList()
                }
            }
        }
        .canvasList()
    }
}

struct EditorItem: Identifiable {
    let editor: DayOneOffer.Editor
    var id: Int { editor.hashValue }
}

// One way of spending toward the bonus: its bar, what it spends a month,
// and when it gets there or how far it gets.
struct ScenarioRow: View {
    let scenario: OfferScenario

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(scenario.title).font(.headline)
            ProgressView(value: scenario.fraction)
                .accessibilityHidden(true)
            ViewThatFits(in: .horizontal) {
                HStack {
                    Text(scenario.monthly)
                    Spacer(minLength: 8)
                    Text(scenario.result).foregroundStyle(.tint).fontWeight(.semibold)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(scenario.monthly)
                    Text(scenario.result).foregroundStyle(.tint).fontWeight(.semibold)
                }
            }
            .font(.subheadline)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(scenario.title). \(scenario.monthly). \(scenario.result)")
    }
}

// A calendar for one day, up to `latest` (today unless told otherwise),
// kept only with Done.
struct OpenedDaySheet: View {
    @Environment(\.dismiss) private var dismiss
    let label: String
    let latest: Date?
    let save: (Date) -> Void
    @State private var day: Date

    init(label: String, day: Date, latest: Date? = .now, save: @escaping (Date) -> Void) {
        self.label = label
        self.latest = latest
        self.save = save
        _day = State(initialValue: day)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Group {
                        if let latest {
                            DatePicker(label, selection: $day, in: ...latest, displayedComponents: .date)
                        } else {
                            DatePicker(label, selection: $day, displayedComponents: .date)
                        }
                    }
                    .datePickerStyle(.graphical)
                }
                .surfaceRows()
            }
            .canvasList()
            .navigationTitle(label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark") { save(day) }
                }
            }
        }
    }
}
