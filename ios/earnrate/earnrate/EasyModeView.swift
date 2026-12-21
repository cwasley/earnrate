import SwiftUI

// Easy mode's preview: the estimate, the two rules and Turn on, worked out
// when the screen opens and again on return from My spending. With rules
// saved it shows them with Turn off, which stays reachable when there's no
// estimate; with no saved cards, a preview across every card and Add my
// cards. Back leaves the mode as it was.
struct EasyModeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var size
    @State private var result: EasyResult?
    // The key `result` was worked out for. Until it matches again, the old
    // estimate stays on screen but its details and Turn on wait.
    @State private var resultKey: String?
    @State private var failure: String?
    @State private var progress: (done: Int, total: Int)?
    @State private var actionFailure: String?
    @State private var attempt = 0

    private var key: String {
        "\(model.revision)|\(model.spendingRevision)|\(model.dataVersion)|\(model.easy.revision)|\(attempt)"
    }

    var body: some View {
        Group {
            if let result {
                switch result.text {
                case .held(let plan), .catalog(let plan): screen(plan, from: result.stamp)
                case .unavailable(let why): unavailable(why)
                }
            } else if let failure {
                LoadFailed(title: "Couldn't work out Easy mode", message: failure) {
                    self.failure = nil
                    attempt += 1
                }
            } else {
                VStack(spacing: 12) {
                    ProgressView()
                    if let progress, progress.total > 0 {
                        Text("Checked \(progress.done) of \(progress.total) cards")
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .safeAreaInset(edge: .bottom) {
            if result?.text.plan == nil, savedMapping != nil, result != nil || failure != nil {
                VStack(spacing: 6) {
                    Button("Turn off") { turnOff() }
                        .destructiveText()
                        .frame(minHeight: 44)
                    if let actionFailure {
                        Text(actionFailure).font(.footnote).foregroundStyle(Color.destructive)
                    }
                }
                .frame(maxWidth: .infinity)
                .padding(.bottom, 8)
            }
        }
        .background(Color.canvas)
        .featureTitle(result?.text.plan?.title ?? "Easy mode")
        .task(id: key) { await load() }
        .onDisappear { model.easy.notice = nil }
    }

    private func load() async {
        progress = nil
        let asked = key
        let accepted = model.easy.choice?.mapping
        do {
            let next = try await model.easyModeScreen(accepted: accepted) { done, total in
                progress = (done, total)
            }
            // Saved rules that no longer fit are turned off, and the preview
            // worked out again beside the reason.
            if accepted != nil, case .unavailable(let why) = next.text, why.savedChoice {
                try model.easy.reset(notice: model.hasCards ? why.message : nil)
                return
            }
            result = next
            resultKey = asked
            failure = nil
        } catch is CancellationError {
        } catch EasyFailure.changed {
            if !Task.isCancelled { attempt += 1 }
        } catch {
            guard !Task.isCancelled else { return }
            result = nil
            failure = error.localizedDescription
        }
    }

    private var savedMapping: EasyMapping? { model.easy.choice?.mapping }

    private var current: Bool { resultKey == key }

    private func screen(_ plan: EasyPlan, from stamp: EasyStamp) -> some View {
        let isOn = savedMapping == plan.mapping
        return List {
            if let notice = model.easy.notice {
                Section {
                    Text(notice)
                        .foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
            }
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text(plan.headline.value)
                        .font(.largeTitle.weight(.bold))
                        .monospacedDigit()
                    Text(plan.headline.label)
                        .foregroundStyle(Color.inkSecondary)
                    ForEach(plan.amounts, id: \.self) { line in
                        Text(line).font(.subheadline.weight(.semibold))
                    }
                    Text(plan.scope)
                        .font(.footnote)
                        .foregroundStyle(Color.inkSecondary)
                        .padding(.top, 4)
                }
                .padding(.vertical, 6)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(plan.spoken) \(plan.scope).")
            }
            .surfaceRows()
            Section {
                let layout = size.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
                    : AnyLayout(HStackLayout(spacing: 14))
                ForEach(plan.rules, id: \.self) { rule in
                    layout {
                        CardArtView(art: rule.art)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(rule.purchase).font(.headline)
                            Text(rule.card).foregroundStyle(Color.inkSecondary)
                        }
                    }
                    .padding(.vertical, 4)
                    .accessibilityElement(children: .combine)
                }
            }
            .surfaceRows()
            Section {
                RowLink(value: Route.mySpending) {
                    HStack(spacing: 10) {
                        FeatureBadge(feature: .mySpending)
                        Text(plan.spendingTitle)
                    }
                }
                NavigationLink(plan.detailsTitle, value: Route.easyDetails(plan.details))
                    .disabled(!current)
            }
            .surfaceRows()
            actions(plan, isOn: isOn, stamp: stamp)
        }
        .canvasList()
    }

    @ViewBuilder
    private func actions(_ plan: EasyPlan, isOn: Bool, stamp: EasyStamp) -> some View {
        if case .catalog = result?.text, let action = plan.action {
            Section {
                Button(action) { model.addingCards = true }
                    .buttonStyle(AccentButtonStyle())
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
            } footer: {
                Text(plan.privacy).foregroundStyle(Color.inkSecondary)
            }
        } else if isOn {
            if let alternative = plan.alternative {
                Section {
                    Button(alternative.action) { save(alternative.mapping, stamp) }
                        .disabled(!current)
                } footer: {
                    Text(alternative.text).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
            }
            turnOffSection
        } else if let action = plan.action {
            Section {
                Button(action) { save(plan.mapping, stamp) }
                    .buttonStyle(AccentButtonStyle())
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
                    .disabled(!current)
                    .opacity(current ? 1 : 0.5)
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    Text(plan.privacy).foregroundStyle(Color.inkSecondary)
                    if let actionFailure { Text(actionFailure).foregroundStyle(Color.destructive) }
                }
            }
            if savedMapping != nil { turnOffSection }
        } else {
            Section {} footer: {
                Text(plan.privacy).foregroundStyle(Color.inkSecondary)
            }
            if savedMapping != nil { turnOffSection }
        }
    }

    private var turnOffSection: some View {
        Section {
            Button("Turn off") { turnOff() }
                .destructiveText()
        } footer: {
            if let actionFailure { Text(actionFailure).foregroundStyle(Color.destructive) }
        }
        .surfaceRows()
    }

    private func unavailable(_ why: EasyUnavailable) -> some View {
        ContentUnavailableView {
            Label("Easy mode", systemImage: "rectangle.on.rectangle")
        } description: {
            Text(why.message).foregroundStyle(Color.inkSecondary)
        } actions: {
            switch why.code {
            case "no-counted-spend", "no-feasible-plan":
                HStack(spacing: 8) {
                    FeatureBadge(feature: .mySpending)
                    NavigationLink("My spending", value: Route.mySpending)
                        .buttonStyle(AccentButtonStyle())
                }
            default:
                Button(model.home?.failed.retry ?? "Try again") { attempt += 1 }
                    .buttonStyle(AccentButtonStyle())
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func save(_ mapping: EasyMapping, _ stamp: EasyStamp) {
        do {
            try model.turnOnEasy(mapping, from: stamp)
            actionFailure = nil
            UIAccessibility.post(notification: .announcement, argument: "Easy mode is on")
            dismiss()
        } catch {
            actionFailure = error.localizedDescription
            if error as? EasyFailure == .changed { attempt += 1 }
        }
    }

    private func turnOff() {
        do {
            try model.turnOffEasy()
            actionFailure = nil
            UIAccessibility.post(notification: .announcement, argument: "Easy mode is off")
        } catch {
            actionFailure = error.localizedDescription
        }
    }
}
