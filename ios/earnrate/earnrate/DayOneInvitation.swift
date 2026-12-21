import SwiftUI

// Offered once, after an Add cards batch closes with Done: each card just
// added with something to set up, and Set it up beside each. Later, a swipe
// or a tap elsewhere closes it and marks nothing; Day one stays a tap away
// on each card's page.
struct DayOneInvitationSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var size
    let invitation: DayOneInvitation

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 24) {
                    ForEach(invitation.cards, id: \.card.id) { item in
                        VStack(spacing: 12) {
                            CardArtView(art: item.card.art, width: invitation.cards.count == 1 ? 120 : 72)
                            VStack(spacing: 4) {
                                if invitation.cards.count > 1 {
                                    Text(item.card.shortName).font(.headline)
                                }
                                if let headline = item.headline {
                                    Text(headline)
                                        .font(invitation.cards.count == 1 ? .title2.bold() : .title3.bold())
                                }
                                Text(item.line)
                                    .font(.subheadline)
                                    .foregroundStyle(Color.inkSecondary)
                            }
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel(item.spoken)
                            HStack(spacing: 8) {
                                FeatureBadge(feature: .dayOne)
                                Button {
                                    open(item.card.id)
                                } label: {
                                    Text(invitation.setUp).frame(maxWidth: .infinity)
                                }
                                .buttonStyle(AccentButtonStyle())
                                .accessibilityHint(item.card.shortName)
                            }
                        }
                    }
                }
                .padding(.horizontal, 24)
                .padding(.vertical, 12)
            }
            .background(Color.canvas)
            .navigationTitle(invitation.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(invitation.later) { dismiss() }
                }
            }
        }
        .presentationDetents(invitation.cards.count == 1 && !size.isAccessibilitySize ? [.medium, .large] : [.large])
        .presentationBackground(Color.canvas)
    }

    // On top of wherever the add landed (the score or My wallet), so Done
    // in Day one goes back there.
    private func open(_ id: String) {
        dismiss()
        model.tab = .wallet
        guard model.walletCards.contains(where: { $0.id == id }) else { return }
        model.walletPath.append(.dayOne(id, preview: false))
    }
}
