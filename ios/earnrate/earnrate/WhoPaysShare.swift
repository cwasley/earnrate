import CoreImage.CIFilterBuiltins
import SwiftUI

struct WhoPaysShareText: Decodable {
    let title: String
    let note: String
    let cards: String
    let warning: String
    let showCode: String
    let sendLink: String
    let scan: String
    let code: String
}

struct WhoPaysShareLink: Decodable, Equatable {
    let url: String?
    let problem: String?
}

// Share your cards, below picking the other person's cards by hand and the
// kept partner's comparison: the person's own products, all ticked to
// start, and the warning right above Show code and Send link. The code is
// drawn only after Show code, above the list, and opening the list to
// change the ticks takes it away. The code and the link carry the same URL,
// product codes only. With nothing ticked only those two wait.
struct WhoPaysShareSections: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    let text: WhoPaysScreenText
    let openPartner: () -> Void
    let pickTheirs: () -> Void
    @State private var chosen: [String]?
    @State private var encoded: (ids: [String], link: WhoPaysShareLink)?
    @State private var showingCode: Bool
    @State private var expanded: Bool

    init(text: WhoPaysScreenText, cards: Int, showCode: Bool = false, openPartner: @escaping () -> Void,
         pickTheirs: @escaping () -> Void) {
        self.text = text
        self.openPartner = openPartner
        self.pickTheirs = pickTheirs
        _showingCode = State(initialValue: showCode)
        _expanded = State(initialValue: cards <= 4)
    }

    private var cards: [CardRow] { model.walletCards }
    private var picked: [String] { chosen ?? cards.map(\.id) }
    private var link: WhoPaysShareLink? { encoded?.ids == picked ? encoded?.link : nil }
    private var url: URL? { link?.url.flatMap(URL.init(string:)) }

    // A long wallet's list starts folded into one row, so the warning and
    // the two actions stay in view; the code folds it too.
    private var listed: Bool { expanded && !showingCode }

    var body: some View {
        let words = text.share
        Section {
            Button(action: pickTheirs) {
                HStack {
                    Text(text.pickTheirs).foregroundStyle(Color.primary)
                    Spacer(minLength: 8)
                    RowChevron()
                }
                .contentShape(Rectangle())
            }
            if model.partner.state != .missing {
                Button(action: openPartner) {
                    HStack {
                        Text(text.sides.saved).foregroundStyle(Color.primary)
                        Spacer(minLength: 8)
                        if let cards = model.partner.cards {
                            Text(cards.count, format: .number).foregroundStyle(Color.inkSecondary)
                        }
                        RowChevron()
                    }
                    .contentShape(Rectangle())
                }
            }
        }
        .surfaceRows()
        Section {
            if showingCode, let url, let code = QRCode.image(url.absoluteString) {
                VStack(spacing: 10) {
                    Image(uiImage: code)
                        .interpolation(.none)
                        .resizable()
                        .scaledToFit()
                        .frame(maxWidth: size.isAccessibilitySize ? .infinity : 220)
                        .padding(14)
                        .background(Color.white, in: RoundedRectangle(cornerRadius: 16))
                        .accessibilityElement()
                        .accessibilityLabel(words.code)
                        .accessibilityAddTraits(.isImage)
                    Text(words.scan)
                        .font(.headline)
                        .foregroundStyle(Color.primary)
                }
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
            }
        } header: {
            if !showingCode {
                VStack(alignment: .leading, spacing: 6) {
                    Text(words.title)
                        .font(.title2.bold())
                        .foregroundStyle(Color.primary)
                    Text(words.note)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                }
                .textCase(nil)
                .padding(.bottom, 4)
            }
        }
        Section {
            if listed {
                ForEach(cards) { card in
                    Button { toggle(card.id) } label: {
                        HStack(spacing: 12) {
                            CardListRow(card: card)
                            Spacer(minLength: 8)
                            Image(systemName: "checkmark")
                                .font(.body.weight(.semibold))
                                .foregroundStyle(.tint)
                                .opacity(picked.contains(card.id) ? 1 : 0)
                                .accessibilityHidden(true)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(picked.contains(card.id) ? .isSelected : [])
                }
            } else {
                Button {
                    showingCode = false
                    expanded = true
                } label: {
                    HStack {
                        Text(words.cards).foregroundStyle(Color.primary)
                        Spacer(minLength: 8)
                        Text(picked.count, format: .number).foregroundStyle(Color.inkSecondary)
                        RowChevron()
                    }
                    .contentShape(Rectangle())
                }
            }
        }
        .surfaceRows()
        Section {
            VStack(spacing: 14) {
                Text(link?.problem ?? words.warning)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if !showingCode {
                    Button(words.showCode) {
                        showingCode = true
                        AccessibilityNotification.Announcement(words.scan).post()
                    }
                    .buttonStyle(AccentButtonStyle())
                    .frame(maxWidth: .infinity)
                    .disabled(url == nil)
                    .opacity(url == nil ? 0.4 : 1)
                }
                if let url {
                    ShareLink(item: url, preview: SharePreview(text.title)) {
                        Text(words.sendLink).font(.subheadline.weight(.semibold))
                    }
                    .frame(minHeight: 44)
                } else {
                    Button {} label: {
                        Text(words.sendLink).font(.subheadline.weight(.semibold))
                    }
                    .frame(minHeight: 44)
                    .disabled(true)
                }
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 4, leading: 20, bottom: 4, trailing: 20))
        }
        .task(id: picked) { [ids = picked] in
            do {
                let next = try await model.whoPaysShare(ids)
                guard !Task.isCancelled else { return }
                encoded = (ids, next)
            } catch is CancellationError {
            } catch {
                guard !Task.isCancelled else { return }
                encoded = nil
            }
        }
    }

    private func toggle(_ id: String) {
        var next = picked
        if let i = next.firstIndex(of: id) { next.remove(at: i) } else { next.append(id) }
        chosen = next
        showingCode = false
    }
}

// A QR code for a URL, drawn one pixel per module; the view scales it up
// without smoothing.
enum QRCode {
    static func image(_ text: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage,
              let cg = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: cg)
    }
}
