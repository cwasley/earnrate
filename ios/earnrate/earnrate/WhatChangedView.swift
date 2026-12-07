import SwiftUI

// What issuers changed on the saved cards lately: old and new terms, the
// date and the issuer's page. Where a card change notification opens, and a
// row on My wallet; it stays when the notifications are off.
struct WhatChangedView: View {
    @Environment(AppModel.self) private var model
    @State private var screen: WhatChanged?
    @State private var failure: String?
    @State private var attempt = 0

    var body: some View {
        Group {
            if let screen {
                list(screen)
            } else if let failure {
                LoadFailed(title: model.home?.failed.changes ?? "", message: failure) {
                    self.failure = nil
                    attempt += 1
                }
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle(screen?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: "\(model.revision)|\(model.dataVersion)|\(attempt)") {
            do {
                screen = try await model.whatChanged()
                failure = nil
            } catch {
                screen = nil
                failure = error.localizedDescription
            }
        }
    }

    private func list(_ screen: WhatChanged) -> some View {
        List {
            Section {
            } footer: {
                Text(screen.lead).foregroundStyle(Color.inkSecondary)
                    .font(.subheadline)
            }
            if screen.changes.isEmpty {
                Section {
                    Text(screen.empty)
                        .foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
            }
            ForEach(screen.changes) { change in
                Section {
                    ChangeRow(change: change)
                }
                .surfaceRows()
            }
        }
        .canvasList()
    }
}

private struct ChangeRow: View {
    let change: WhatChanged.Change

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 12) {
                CardArtView(art: change.art, width: 36)
                Text(change.card)
                    .font(.subheadline.weight(.semibold))
            }
            Text(change.what)
                .font(.body)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 6) {
                Text(change.date)
                if let source = change.source, let url = URL(string: source.url) {
                    Text("·")
                        .accessibilityHidden(true)
                    Link(source.label, destination: url)
                }
            }
            .font(.footnote)
            .foregroundStyle(Color.inkSecondary)
        }
        .padding(.vertical, 2)
    }
}
