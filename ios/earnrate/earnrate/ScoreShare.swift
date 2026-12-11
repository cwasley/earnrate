import LinkPresentation
import SwiftUI
import UniformTypeIdentifiers

// The score's Share button, and the sheet it opens with the two switches and
// a preview of the picture.
struct ScoreShareButton: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    let score: WalletScore

    init(score: WalletScore) {
        self.score = score
    }

    @State private var sharing = false

    var body: some View {
        Button("Share", systemImage: "square.and.arrow.up") { sharing = true }
            .closedFromOutside($sharing)
            .sheet(isPresented: $sharing) {
                ScoreShareSheet(score: score)
            }
        #if DEBUG
            .task {
                guard model.screenshotDetail == "score-picture" else { return }
                sharing = true
                // Debug builds leave the picture in each of its four forms
                // in the app's temporary folder, for review.
                for cards in [true, false] {
                    for shown in [true, false] {
                        let name = "score-picture-cards-\(cards ? "on" : "off")-score-\(shown ? "on" : "off").png"
                        try? ScorePicture.png(score, showCards: cards, showScore: shown, dark: scheme == .dark)?
                            .write(to: FileManager.default.temporaryDirectory.appending(path: name))
                    }
                }
            }
        #endif
    }
}

private struct ScoreShareSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var size
    let score: WalletScore

    @State private var showCards = true
    @State private var showScore = true
    @State private var picture: (choice: Choice, file: SheetPictureFile, square: Data?)?
    @State private var opening = false

    private struct Choice: Hashable {
        let cards: Bool
        let score: Bool
        let dark: Bool
    }

    private var choice: Choice { Choice(cards: showCards, score: showScore && score.score != nil, dark: scheme == .dark) }
    private var ready: SheetPictureFile? { picture?.choice == choice ? picture?.file : nil }

    var body: some View {
        NavigationStack {
            // Share under the switches while it all fits; past that, the
            // preview and switches scroll and Share stays above the home
            // indicator.
            ViewThatFits(in: .vertical) {
                column(withButton: true)
                    .frame(maxHeight: .infinity, alignment: .top)
                ScrollView {
                    column(withButton: false)
                }
                .safeAreaBar(edge: .bottom) {
                    shareButton
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                }
            }
            .background(Color.canvas)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
            }
        }
        .task(id: choice) {
            let choice = choice
            if let png = ScorePicture.png(score, showCards: choice.cards, showScore: choice.score, dark: choice.dark) {
                let square = ScorePicture.png(score, showCards: choice.cards, showScore: choice.score, dark: choice.dark, square: true)
                picture = (choice, SheetPictureFile(png: png, filename: "earnrate-score.png"), square)
            }
        }
    }

    private func column(withButton: Bool) -> some View {
        VStack(spacing: 20) {
            preview
            switches
            if withButton { shareButton }
        }
        .padding(16)
        .frame(maxWidth: 520)
        .frame(maxWidth: .infinity)
    }

    private var shareButton: some View {
        Button { share() } label: {
            Label {
                Text("Share")
            } icon: {
                if opening { ProgressView() } else { Image(systemName: "square.and.arrow.up") }
            }
            .frame(minHeight: 26)
        }
        .buttonStyle(AccentButtonStyle())
        .disabled(ready == nil || opening)
    }

    private var preview: some View {
        let width: CGFloat = size.isAccessibilitySize ? 220 : 300
        return Group {
            if let image = (ready ?? picture?.file).flatMap({ UIImage(data: $0.png) }) {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
            } else {
                choice.dark ? PicturePalette.dark.paper : PicturePalette.light.paper
            }
        }
        .frame(width: width, height: width * ScorePicture.size.height / ScorePicture.size.width)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(choice.dark ? .white.opacity(0.1) : .black.opacity(0.08), lineWidth: 1)
        }
        .shadow(color: .black.opacity(0.12), radius: 10, y: 4)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isImage)
        .accessibilityLabel(ScorePicture.words(score, showCards: choice.cards, showScore: choice.score))
    }

    private var switches: some View {
        VStack(spacing: 0) {
            Toggle(score.share.cardsSwitch, isOn: $showCards)
                .padding(.vertical, 12)
            if score.score != nil {
                Divider()
                Toggle(score.share.scoreSwitch, isOn: $showScore)
                    .padding(.vertical, 12)
            }
        }
        .padding(.horizontal, 16)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func share() {
        guard let file = ready, !opening else { return }
        opening = true
        let shown = choice.score
        let link = score.share.url
        let title = shown ? score.share.title : score.share.untitled
        let square = picture?.square
        Task { @MainActor in
            await PictureShare.present(file, title: title, items: { item in
                ScoreShareForm.chosen.items(item, link: link, title: title, picture: file.png, square: square)
            }) { opening = false }
        }
    }
}

// What the score's Share sends to Messages, Mail and the like. Photos,
// Files, Print and a contact always get the picture alone. Only a real
// phone shows which one a friend's Messages keeps: change `chosen`.
private enum ScoreShareForm {
    // One bubble: the link, under a preview built here from the picture.
    // Copy and AirDrop take the picture.
    case link
    // Two bubbles, the picture and then the link as text (1.5).
    case pictureAndLink
    // The picture alone; its printed address is the way in.
    case picture

    static let chosen = ScoreShareForm.link

    @MainActor
    func items(_ item: SheetShareItem, link: String, title: String, picture: Data, square: Data?) -> [Any] {
        switch self {
        case .link:
            let takers = PictureShare.keepers.union([.copyToPasteboard, .airDrop])
            item.only = takers
            item.describes = false
            let preview = ScoreLinkItem.preview(link: link, title: title, picture: picture, square: square)
            return [ScoreLinkItem(link: link, preview: preview, skips: takers), item]
        case .pictureAndLink:
            return [item, ScoreLinkItem(link: link, preview: nil, skips: PictureShare.keepers)]
        case .picture:
            return [item]
        }
    }
}

// The link, to every place but `skips`: as text beside the picture, or with
// a `preview` as the one thing shared, a URL whose preview comes from here.
// The preview is built on the phone; nothing fetches the page.
private final class ScoreLinkItem: NSObject, UIActivityItemSource {
    let link: String
    let preview: LPLinkMetadata?
    let skips: Set<UIActivity.ActivityType>

    init(link: String, preview: LPLinkMetadata?, skips: Set<UIActivity.ActivityType>) {
        self.link = link
        self.preview = preview
        self.skips = skips
    }

    // The sheet's header shows the icon, square; the whole picture is the
    // preview's image.
    static func preview(link: String, title: String, picture: Data, square: Data?) -> LPLinkMetadata? {
        guard let url = URL(string: link) else { return nil }
        let metadata = LPLinkMetadata()
        metadata.originalURL = url
        metadata.url = url
        metadata.title = title
        metadata.imageProvider = NSItemProvider(item: picture as NSData, typeIdentifier: UTType.png.identifier)
        metadata.iconProvider = NSItemProvider(item: (square ?? picture) as NSData, typeIdentifier: UTType.png.identifier)
        return metadata
    }

    private var shared: Any { preview?.url ?? link }

    // Text, even when a URL goes: a web URL among the items takes Save to
    // Files and Add to Shared Album out of the sheet, and the picture with
    // them.
    func activityViewControllerPlaceholderItem(_ controller: UIActivityViewController) -> Any { link }

    func activityViewController(_ controller: UIActivityViewController, itemForActivityType type: UIActivity.ActivityType?) -> Any? {
        if let type, skips.contains(type) { return nil }
        return shared
    }

    func activityViewControllerLinkMetadata(_ controller: UIActivityViewController) -> LPLinkMetadata? { preview }
}

// The picture that's shared: the badge, the title and, by its switches, the
// cards and the score. Nothing else about the person or their cards: tests
// pin which fields this file reads. Light or dark as the app is when it's
// drawn; the badge keeps its own colors. 1080 × 1350 pixels.
struct ScorePicture: View {
    let score: WalletScore
    let showCards: Bool
    let showScore: Bool
    // Widened to a square on the same background, for the share sheet's
    // square thumbnail, which crops a taller picture's printed address.
    var square = false
    var dark = false

    init(score: WalletScore, showCards: Bool, showScore: Bool) {
        self.score = score
        self.showCards = showCards
        self.showScore = showScore
    }

    static let size = CGSize(width: 360, height: 450)

    private var colors: PicturePalette { dark ? .dark : .light }
    private var paper: Color { colors.paper }
    private var wash: Color { colors.wash }
    private var ink: Color { colors.ink }
    private var muted: Color { colors.muted }
    private var line: Color { colors.line }
    private var accent: Color { colors.accent }

    private let pad: CGFloat = 24
    private let badgeWidth: CGFloat = 196

    private var numbered: Bool { showScore && score.score != nil }
    private var cards: [WalletScore.ShareCard] { showCards ? score.share.cards : [] }

    var body: some View {
        VStack(spacing: 0) {
            Spacer(minLength: 28)
            if let rank = score.rank, let badge = ScoreBadge.image(rank: rank.id, dark: dark) {
                Image(uiImage: badge)
                    .resizable()
                    .scaledToFit()
                    .frame(width: badgeWidth)
            }
            Text(numbered ? score.share.title : score.share.untitled)
                .font(.system(size: 24, weight: .bold))
                .foregroundStyle(ink)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.top, 20)
            if numbered {
                Text(score.outOf)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(muted)
                    .padding(.top, 4)
            }
            if !cards.isEmpty {
                cardList
                    .padding(.top, 24)
            }
            Spacer(minLength: 16)
            Rectangle().fill(line).frame(height: 0.67)
            Text(score.share.footer)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(accent)
                .padding(.top, 12)
                .padding(.bottom, 20)
        }
        .padding(.horizontal, pad)
        .frame(width: Self.size.width, height: Self.size.height)
        .frame(width: square ? Self.size.height : Self.size.width)
        .background(LinearGradient(colors: [wash, paper], startPoint: .top, endPoint: .center))
        .environment(\.colorScheme, dark ? .dark : .light)
        .dynamicTypeSize(.large)
    }

    // Up to three cards side by side under the title; more in two columns,
    // each row shorter as the list grows so the footer keeps its place.
    @ViewBuilder
    private var cardList: some View {
        if cards.count <= 3 {
            HStack(alignment: .top, spacing: 14) {
                ForEach(cards, id: \.cardId) { card in
                    VStack(spacing: 6) {
                        CardArtView(art: card.art, width: 84, scales: false)
                        Text(card.name)
                            .font(.system(size: 9.3, weight: .semibold))
                            .foregroundStyle(ink)
                            .multilineTextAlignment(.center)
                            .lineLimit(2)
                            .minimumScaleFactor(0.8)
                    }
                    .frame(width: 96)
                }
            }
        } else {
            let rows = (cards.count + 1) / 2
            let room: CGFloat = numbered ? 150 : 170
            let height = min(30, room / CGFloat(rows))
            let art = (height * 0.74 * 86 / 54).rounded()
            let font = min(9.3, max(6.5, height * 0.34))
            let column = (Self.size.width - pad * 2 - 14) / 2
            VStack(spacing: 0) {
                ForEach(Array(stride(from: 0, to: cards.count, by: 2)), id: \.self) { first in
                    HStack(spacing: 14) {
                        ForEach(cards[first..<min(first + 2, cards.count)], id: \.cardId) { card in
                            HStack(spacing: 8) {
                                CardArtView(art: card.art, width: art, scales: false)
                                Text(card.name)
                                    .font(.system(size: font, weight: .semibold))
                                    .foregroundStyle(ink)
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.7)
                            }
                            .frame(width: column, height: height, alignment: .leading)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }

    // What the picture says, for VoiceOver on its preview.
    static func words(_ score: WalletScore, showCards: Bool, showScore: Bool) -> String {
        let numbered = showScore && score.score != nil
        var words = [numbered ? score.share.title : score.share.untitled]
        if numbered { words.append(score.outOf) }
        if showCards { words += score.share.cards.map(\.name) }
        words.append(score.share.footer)
        return words.joined(separator: ", ")
    }

    // A PNG of the picture at three times its size.
    @MainActor
    static func png(_ score: WalletScore, showCards: Bool, showScore: Bool, dark: Bool, square: Bool = false) -> Data? {
        var picture = ScorePicture(score: score, showCards: showCards, showScore: showScore)
        picture.square = square
        picture.dark = dark
        let renderer = ImageRenderer(content: picture)
        renderer.scale = 3
        renderer.proposedSize = ProposedViewSize(width: square ? size.height : size.width, height: size.height)
        return renderer.uiImage?.pngData()
    }
}
