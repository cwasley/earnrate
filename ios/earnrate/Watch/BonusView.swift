import SwiftUI

// Every tracked bonus, first in the engine's order on top: confirmed
// spending as a ring, or the amount alone when the spend it needs isn't
// known.
struct BonusView: View {
    let bonuses: [WatchScreen.Bonus]
    @Environment(\.redactionReasons) private var redaction

    var body: some View {
        Group {
            if bonuses.isEmpty {
                WatchMessage(text: "No bonus tracked", symbol: "gift")
            } else {
                ScrollView {
                    VStack(spacing: 14) {
                        ForEach(bonuses) { bonus in
                            BonusPanel(bonus: bonus)
                                .accessibilityElement(children: .ignore)
                                .accessibilityLabel(redaction.contains(.privacy) ? "Bonus" : bonus.spoken)
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
            }
        }
        .navigationTitle("Bonus")
    }
}

struct BonusPanel: View {
    let bonus: WatchScreen.Bonus
    @Environment(\.redactionReasons) private var redaction
    @ScaledMetric(relativeTo: .title3) private var size: CGFloat = 112
    @ScaledMetric(relativeTo: .headline) private var swatch: CGFloat = 12

    var body: some View {
        VStack(spacing: 4) {
            Group {
                if let fraction = bonus.fraction {
                    ZStack {
                        Circle()
                            .stroke(WatchStyle.accent.opacity(0.25), lineWidth: 8)
                        Circle()
                            // Progress tells which bonus it is: none drawn while private.
                            .trim(from: 0, to: redaction.contains(.privacy) ? 0 : min(max(fraction, 0), 1))
                            .stroke(WatchStyle.accent, style: StrokeStyle(lineWidth: 8, lineCap: .round))
                            .rotationEffect(.degrees(-90))
                        figure
                            .padding(14)
                    }
                    .frame(width: size, height: size)
                } else {
                    figure
                }
                HStack(spacing: 5) {
                    CardSwatch(color: bonus.color, height: swatch)
                    Text(bonus.name)
                        .font(.headline)
                }
            }
            if let days = bonus.days {
                Text(days)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            if let posts = bonus.posts {
                Text(posts)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
        }
        // The deadline and posting month too: they tell which bonus it is.
        .privacySensitive()
    }

    private var figure: some View {
        VStack(spacing: 0) {
            Text(bonus.figure)
                .font(.title3.weight(.semibold))
                .minimumScaleFactor(0.6)
            if let of = bonus.of {
                Text(of)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .minimumScaleFactor(0.6)
            }
        }
        .multilineTextAlignment(.center)
    }
}
