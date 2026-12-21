import SwiftUI

// What earnrate is, which card data and app version this is, and the
// site's privacy, terms and support pages, which open in Safari.
struct AboutView: View {
    @Environment(AppModel.self) private var model
    @State private var about: About?
    @State private var failure: String?
    @State private var attempt = 0

    var body: some View {
        List {
            if let about {
                Section {
                    VStack(alignment: .leading, spacing: 12) {
                        EarnrateWordmark()
                        Text(about.lead)
                    }
                } footer: {
                    Text(about.privacy).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                Section {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(about.data.label)
                        Text(about.data.detail)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                        if let refused = about.data.refused {
                            Text(refused)
                                .font(.subheadline)
                                .foregroundStyle(Color.caution)
                                .padding(.top, 2)
                        }
                    }
                    .accessibilityElement(children: .combine)
                    Text(about.app)
                }
                .surfaceRows()
                .gapOnPixel(headed: false)
                Section {
                    ForEach(about.links) { link in
                        if let url = URL(string: link.url) {
                            Link(destination: url) {
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(link.title)
                                            .foregroundStyle(Color.primary)
                                        if let detail = link.detail {
                                            Text(detail)
                                                .font(.subheadline)
                                                .foregroundStyle(Color.inkSecondary)
                                        }
                                    }
                                    Spacer()
                                    Image(systemName: "arrow.up.forward")
                                        .font(.footnote.weight(.semibold))
                                        .foregroundStyle(Color.inkSecondary)
                                        .accessibilityHidden(true)
                                }
                            }
                        }
                    }
                } footer: {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(about.notes, id: \.self) { Text($0).foregroundStyle(Color.inkSecondary) }
                    }
                }
                .surfaceRows()
            }
        }
        .canvasList()
        .overlay {
            if let failure {
                LoadFailed(title: model.home?.failed.about ?? "", message: failure) {
                    self.failure = nil
                    attempt += 1
                }
            }
        }
        .navigationTitle(about?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: "\(model.dataVersion)|\(attempt)") {
            do {
                about = try await model.about()
                failure = nil
            } catch {
                about = nil
                failure = error.localizedDescription
            }
        }
    }
}
