import SwiftUI

// "How this is worked out" for a figure built on My spending: which amounts
// came from logged purchases, which were edited and which are typical.
// Always closed at first. A screen's own lines (its rule, assumptions) go
// first, so one fold holds the routine reasoning.
struct SpendingDetails: View {
    let basis: SpendingBasis
    var lead: [String] = []

    var body: some View {
        AssumesDisclosure(title: basis.title, lines: lead + [basis.history].compactMap { $0 } + basis.lines)
    }
}

// A figure's own explanation lines, then the saved amounts' lines, in one
// closed fold. `stale` drops the amounts' lines when the figure was worked
// out for other amounts than the ones saved now; `onlyYours` shows the fold
// only when there are such lines, so typical spending adds nothing.
struct FigureDetails: View {
    @Environment(AppModel.self) private var model
    // Nil takes the explanation's own title, once it's worked out.
    var title: String? = nil
    var lines: [String] = []
    var stale = false
    var onlyYours = false
    @State private var basis: SpendingBasis?

    private var spending: [String] { stale ? [] : basis?.lines ?? [] }

    var body: some View {
        Group {
            if let shown = title ?? basis?.title, !(onlyYours && spending.isEmpty) {
                AssumesDisclosure(title: shown, lines: lines + spending)
            }
        }
        .task(id: "\(model.spendingRevision)|\(model.spendingEvidenceRevision)") {
            basis = await model.savedSpendingBasis()
        }
    }
}

// The same fold for screens outside the editor, worked out from the saved
// amounts and redone when they or their sources change. Shows nothing until
// it has an answer, and nothing when the engine can't give one.
struct SavedSpendingDetails: View {
    @Environment(AppModel.self) private var model
    var keys: [String]? = nil
    var lead: [String] = []
    @State private var basis: SpendingBasis?

    var body: some View {
        Group {
            if let basis { SpendingDetails(basis: basis, lead: lead) }
        }
        .task(id: "\(model.spendingRevision)|\(model.spendingEvidenceRevision)|\(keys ?? [])") {
            do {
                basis = try await model.currentSpendingBasis(keys: keys)
            } catch is CancellationError {
            } catch {
                basis = nil
            }
        }
    }
}
