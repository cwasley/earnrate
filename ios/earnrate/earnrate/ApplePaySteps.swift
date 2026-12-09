import SwiftUI

// Plain drawings of the Shortcuts screens where people get lost, keyed by
// a step's place in applePayText's iOS 27 lists. tests/ios-applepay-steps.test.ts
// holds each key to the words of its step.
enum ShortcutsPicture {
    case automationPlus, walletAnyCard, transactionAmount, automationSwitch

    static func byHand(_ step: Int) -> ShortcutsPicture? {
        [1: .automationPlus, 2: .walletAnyCard, 4: .transactionAmount][step]
    }

    static func added(_ step: Int) -> ShortcutsPicture? {
        [2: .automationSwitch][step]
    }

    var label: String {
        switch self {
        case .automationPlus: "The Automation screen in Shortcuts, with the plus button at the top right marked"
        case .walletAnyCard: "A list of automation triggers, with the Wallet row, set to Any Card, marked"
        case .transactionAmount: "The Log a Purchase action with Transaction filled in, and its menu with Amount marked"
        case .automationSwitch: "The Automation screen, with the switch beside When I tap a Wallet pass or payment card turned on and marked"
        }
    }
}

// A numbered step with its picture beside it, or under it once the text is
// large enough that beside would squeeze it.
struct ShortcutsStep<Step: View>: View {
    @Environment(\.dynamicTypeSize) private var size
    let picture: ShortcutsPicture?
    @ViewBuilder let step: () -> Step

    var body: some View {
        if let picture {
            if size >= .xxLarge {
                VStack(alignment: .stepText, spacing: 10) {
                    step()
                    ShortcutsPictureView(picture: picture)
                        .alignmentGuide(.stepText) { $0[.leading] }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                HStack(spacing: 12) {
                    step()
                        .frame(maxWidth: .infinity, alignment: .leading)
                    ShortcutsPictureView(picture: picture)
                }
            }
        } else {
            step()
        }
    }
}

extension HorizontalAlignment {
    private enum StepText: AlignmentID {
        static func defaultValue(in d: ViewDimensions) -> CGFloat { d[.leading] }
    }

    // A step's words, so its picture lines up under them rather than its number.
    static let stepText = HorizontalAlignment(StepText.self)
}

struct ShortcutsPictureView: View {
    let picture: ShortcutsPicture

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            switch picture {
            case .automationPlus: automationPlus
            case .walletAnyCard: walletAnyCard
            case .transactionAmount: transactionAmount
            case .automationSwitch: automationSwitch
            }
        }
        .font(.system(size: 10))
        .foregroundStyle(Color(.label))
        .lineLimit(1)
        .padding(8)
        .frame(width: 160, alignment: .topLeading)
        .background(Color(.systemGroupedBackground), in: screen)
        .overlay(screen.strokeBorder(Color(.separator), lineWidth: 1))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(picture.label)
        .accessibilityAddTraits(.isImage)
    }

    private var screen: RoundedRectangle { RoundedRectangle(cornerRadius: 14, style: .continuous) }

    private var automationPlus: some View {
        Group {
            HStack(spacing: 2) {
                Image(systemName: "chevron.left").fontWeight(.semibold)
                Text("Library")
                Spacer(minLength: 4)
                Image(systemName: "plus")
                    .font(.system(size: 13, weight: .semibold))
                    .frame(width: 22, height: 22)
                    .marked(Circle())
                    .padding(2)
            }
            .foregroundStyle(Color(.systemBlue))
            title("Automation")
            blankRow("clock")
            blankRow("wifi")
        }
    }

    private var walletAnyCard: some View {
        Group {
            blankRow("clock")
            row {
                symbol("wallet.pass.fill", Color(.systemBlue))
                Text("Wallet").fontWeight(.semibold)
                Spacer(minLength: 4)
                Text("Any Card").foregroundStyle(Color(.secondaryLabel))
            }
            .marked(RoundedRectangle(cornerRadius: 6, style: .continuous))
            blankRow("wifi")
            blankRow("alarm")
        }
    }

    private var transactionAmount: some View {
        Group {
            row {
                Text("Log")
                Text("Transaction")
                    .foregroundStyle(Color(.systemBlue))
                    .padding(.horizontal, 4)
                    .padding(.vertical, 1)
                    .background(Color(.systemBlue).opacity(0.15), in: Capsule())
                Text("at Store")
                    .foregroundStyle(Color(.secondaryLabel))
            }
            VStack(alignment: .leading, spacing: 0) {
                menuItem("Merchant")
                Divider()
                menuItem("Amount")
                    .marked(RoundedRectangle(cornerRadius: 4, style: .continuous))
                    .padding(.horizontal, 3)
                Divider()
                menuItem("Card or Pass")
            }
            .padding(.vertical, 2)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            .padding(.leading, 18)
        }
    }

    private var automationSwitch: some View {
        Group {
            title("Automation")
            row(height: nil) {
                Text("When I tap a Wallet pass or payment card")
                    .lineLimit(4)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 2)
                Capsule()
                    .fill(Color(.systemGreen))
                    .frame(width: 28, height: 17)
                    .overlay(alignment: .trailing) {
                        Circle().fill(.white).padding(2)
                    }
                    .padding(2)
                    .marked(Capsule())
            }
            blankRow("clock")
        }
    }

    private func title(_ words: String) -> some View {
        Text(words).font(.system(size: 14, weight: .bold))
    }

    private func symbol(_ name: String, _ color: Color) -> some View {
        Image(systemName: name)
            .foregroundStyle(color)
            .frame(width: 14)
    }

    private func row<Content: View>(height: CGFloat? = 24, @ViewBuilder _ content: () -> Content) -> some View {
        HStack(spacing: 5) { content() }
            .padding(.horizontal, 6)
            .padding(.vertical, height == nil ? 6 : 0)
            .frame(maxWidth: .infinity, minHeight: height, alignment: .leading)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }

    private func blankRow(_ icon: String) -> some View {
        row {
            symbol(icon, Color(.tertiaryLabel))
            Capsule()
                .fill(Color(.quaternaryLabel))
                .frame(width: 48, height: 5)
        }
    }

    private func menuItem(_ words: String) -> some View {
        Text(words)
            .padding(.horizontal, 6)
            .frame(maxWidth: .infinity, minHeight: 20, alignment: .leading)
    }
}

private extension View {
    // Where to tap: the app's accent, so it can't be mistaken for Shortcuts' own blue.
    func marked<S: InsettableShape>(_ shape: S) -> some View {
        background(shape.fill(Color.accentColor.opacity(0.2)))
            .overlay(shape.inset(by: -1.5).stroke(Color.accentColor, lineWidth: 2.5))
    }
}
