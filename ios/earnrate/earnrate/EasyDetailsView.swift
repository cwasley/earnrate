import SwiftUI

// How this is worked out: both yearly figures, where the difference comes
// from, each rule's conditions and limits, and what the estimate assumes.
struct EasyDetailsView: View {
    let details: EasyDetails

    var body: some View {
        List {
            Section {
                ForEach(details.totals, id: \.self) { total in
                    LabeledContent(total.label, value: total.value)
                        .monospacedDigit()
                }
                if let gap = details.gap {
                    DisclosureGroup(gap.title) {
                        ForEach(gap.rows, id: \.self) { row in
                            VStack(alignment: .leading, spacing: 2) {
                                LabeledContent(row.label, value: row.value)
                                    .monospacedDigit()
                                Text(row.note)
                                    .font(.footnote)
                                    .foregroundStyle(Color.inkSecondary)
                            }
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
            }
            .surfaceRows()
            Section {
                ForEach(details.rules, id: \.self) { rule in
                    DisclosureGroup {
                        Text(rule.earned).font(.subheadline.weight(.semibold))
                        ForEach(rule.lines, id: \.self) { line in
                            Text(line)
                                .font(.subheadline)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(rule.purchase).font(.headline)
                            Text("\(rule.card) · \(rule.how)")
                                .font(.subheadline)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                }
            } header: {
                SectionTitle("Rules and limits")
            }
            .surfaceRows()
            Section {
                ForEach(details.assumptions, id: \.self) { line in
                    LabeledContent(line.label, value: line.value)
                }
            } header: {
                SectionTitle("Assumptions")
            } footer: {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(details.notes, id: \.self) { Text($0) }
                }
                .foregroundStyle(Color.inkSecondary)
                .endsList()
            }
            .surfaceRows()
        }
        .canvasList()
        .navigationTitle(details.title)
        .navigationBarTitleDisplayMode(.inline)
    }
}
