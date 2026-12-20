import LinkPresentation
import PassKit
import SwiftUI

// The cheat sheet as a picture to share, drawn like the site's
// (site/app/sheet-image.ts): the quarter, each purchase with the card, rate
// and any condition on the rate, and the date. Nothing else about the
// person: no reminders, amounts, stores asked about or checkout names.
// Light or dark as the app is when it's drawn. 1080 × 1350 pixels.
struct SheetPicture: View {
    let sheet: WalletHome.Sheet
    var dark = false

    static let size = CGSize(width: 360, height: 450)

    private var colors: PicturePalette { dark ? .dark : .light }
    private var paper: Color { colors.paper }
    private var ink: Color { colors.ink }
    private var muted: Color { colors.muted }
    private var line: Color { colors.line }
    private var accent: Color { colors.accent }

    private let pad: CGFloat = 24

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            rows
                .padding(.horizontal, pad)
                .padding(.top, 14)
            Spacer(minLength: 8)
            footer
                .padding(.horizontal, pad)
                .padding(.bottom, 18)
        }
        .frame(width: Self.size.width, height: Self.size.height)
        .background(paper)
        .environment(\.colorScheme, dark ? .dark : .light)
        .dynamicTypeSize(.large)
    }

    private var header: some View {
        ZStack(alignment: .topTrailing) {
            VStack(alignment: .leading, spacing: 0) {
                Text("earnrate")
                    .font(.system(size: 13.3, weight: .bold))
                    .padding(.top, 22)
                Text(sheet.share.title)
                    .font(.system(size: 22, weight: .bold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .padding(.top, 10)
                    .padding(.trailing, 72)
                Text(sheet.share.subtitle)
                    .font(.system(size: 10))
                    .opacity(0.82)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .padding(.top, 4)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            StackedCards(color: paper, chip: accent)
                .frame(width: 72, height: 48)
                .padding(.top, 17)
        }
        .foregroundStyle(paper)
        .padding(.horizontal, pad)
        .frame(height: 93, alignment: .top)
        .background(accent)
    }

    // A row with a condition under its card is taller by this much.
    private static let conditioned: CGFloat = 1.8

    private var rows: some View {
        let shown = sheet.rows
        let units = shown.reduce(CGFloat(0)) { $0 + ($1.condition == nil ? 1 : Self.conditioned) }
        let unit = min(34.7, (Self.size.height - 93 - 14 - 63 - 8) / max(units, 1))
        return VStack(spacing: 0) {
            ForEach(Array(shown.enumerated()), id: \.offset) { index, row in
                HStack(spacing: 0) {
                    Text(row.label)
                        .font(.system(size: 9.3, weight: .medium))
                        .foregroundStyle(muted)
                        .lineLimit(1)
                        .frame(width: 100, alignment: .leading)
                    VStack(alignment: .leading, spacing: 1) {
                        WordFitName([row.name, row.narrowName ?? row.name])
                            .font(.system(size: 11.3, weight: .semibold))
                            .foregroundStyle(ink)
                        if let condition = row.condition {
                            Text(condition)
                                .font(.system(size: 8.3, weight: .medium))
                                .foregroundStyle(muted)
                                .lineLimit(2)
                                .minimumScaleFactor(0.8)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if !row.rate.isEmpty {
                        Text(row.rate)
                            .font(.system(size: 13.3, weight: .bold))
                            .foregroundStyle(accent)
                            .padding(.leading, 8)
                    }
                }
                .frame(height: row.condition == nil ? unit : unit * Self.conditioned)
                .overlay(alignment: .bottom) {
                    if index < shown.count - 1 {
                        Rectangle().fill(line).frame(height: 0.67)
                    }
                }
            }
        }
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 3) {
            ForEach(sheet.share.footer, id: \.self) { note in
                Text(note)
                    .font(.system(size: 8.7))
                    .foregroundStyle(muted)
            }
            Text(sheet.share.site)
                .font(.system(size: 10.7, weight: .bold))
                .foregroundStyle(accent)
                .padding(.top, 6)
        }
    }

    // A PNG of the picture at three times its size.
    @MainActor
    static func png(_ sheet: WalletHome.Sheet, dark: Bool) -> Data? {
        let renderer = ImageRenderer(content: SheetPicture(sheet: sheet, dark: dark))
        renderer.scale = 3
        renderer.proposedSize = ProposedViewSize(size)
        return renderer.uiImage?.pngData()
    }
}

// The shared pictures' colors, the site's (site/app/picture.ts), so a
// picture looks the same from either. `wash` tops the score picture: the
// 1x badge's top color, and /rate's dark faint accent.
struct PicturePalette {
    let paper, ink, muted, line, accent, wash: Color

    static let light = PicturePalette(
        paper: Color(hex: "#ffffff"),
        ink: Color(hex: "#1d1b19"),
        muted: Color(hex: "#625d58"),
        line: Color(hex: "#e8e1d9"),
        accent: Color(hex: "#9a5020"),
        wash: Color(hex: "#fbf3ed")
    )

    static let dark = PicturePalette(
        paper: Color(hex: "#1c1a18"),
        ink: Color(hex: "#eeebe6"),
        muted: Color(hex: "#a8a29c"),
        line: Color(hex: "#2e2a27"),
        accent: Color(hex: "#e8a877"),
        wash: Color(hex: "#201a16")
    )
}

// The stacked-cards mark (site/app/Logo.tsx), in its 120 × 80 box.
private struct StackedCards: View {
    let color: Color
    let chip: Color

    var body: some View {
        Canvas { context, size in
            let s = size.width / 120
            func box(_ x: CGFloat, _ y: CGFloat) -> Path {
                Path(roundedRect: CGRect(x: x * s, y: y * s, width: 92 * s, height: 58 * s), cornerRadius: 9 * s)
            }
            context.stroke(box(22, 6), with: .color(color.opacity(0.3)), lineWidth: 2 * s)
            context.stroke(box(14, 12), with: .color(color.opacity(0.55)), lineWidth: 2 * s)
            context.fill(box(6, 18), with: .color(color))
            context.fill(Path(roundedRect: CGRect(x: 18 * s, y: 34 * s, width: 16 * s, height: 12 * s), cornerRadius: 2 * s), with: .color(chip))
        }
        .accessibilityHidden(true)
    }
}

// The picture as a file for the share sheet, named as the site names it.
struct SheetPictureFile {
    let png: Data
    let filename: String
}

// The picture's file for the share sheet, under the title and thumbnail
// ShareLink's preview showed. With `only` set, it goes only to those
// places; its placeholder stays the file, so the sheet still offers them.
final class SheetShareItem: NSObject, UIActivityItemSource {
    let url: URL
    let title: String
    let image: UIImage?
    var only: Set<UIActivity.ActivityType>?
    var describes = true

    init(url: URL, title: String, image: UIImage?) {
        self.url = url
        self.title = title
        self.image = image
    }

    func activityViewControllerPlaceholderItem(_ controller: UIActivityViewController) -> Any { url }

    func activityViewController(_ controller: UIActivityViewController, itemForActivityType type: UIActivity.ActivityType?) -> Any? {
        guard let only else { return url }
        return type.map(only.contains) == true ? url : nil
    }

    func activityViewControllerLinkMetadata(_ controller: UIActivityViewController) -> LPLinkMetadata? {
        guard describes else { return nil }
        let metadata = LPLinkMetadata()
        metadata.title = title
        if let image {
            metadata.imageProvider = NSItemProvider(object: image)
            metadata.iconProvider = metadata.imageProvider
        }
        return metadata
    }
}

// The system share sheet for a picture; `items` may set the picture's item
// up and put others beside it. It comes from UIKit, not ShareLink, so a
// button can show it's opening until the sheet is up: iOS takes over a
// second. `done` runs once the sheet is up, or as soon as it can't be shown.
enum PictureShare {
    // Places that keep a picture, never a link.
    static let keepers: Set<UIActivity.ActivityType> = [
        .saveToCameraRoll,
        .assignToContact,
        .print,
        UIActivity.ActivityType(rawValue: "com.apple.DocumentManagerUICore.SaveToFiles"),
        UIActivity.ActivityType(rawValue: "com.apple.mobileslideshow.StreamShareService"),
    ]

    @MainActor
    static func present(
        _ picture: SheetPictureFile,
        title: String,
        items: (SheetShareItem) -> [Any] = { [$0] },
        done: @escaping () -> Void
    ) async {
        // A frame for the spinner before the sheet's setup holds the main thread.
        try? await Task.sleep(for: .milliseconds(50))
        let url = FileManager.default.temporaryDirectory.appending(path: picture.filename)
        guard (try? picture.png.write(to: url)) != nil, let top = topController() else {
            done()
            return
        }
        let item = SheetShareItem(url: url, title: title, image: UIImage(data: picture.png))
        let controller = UIActivityViewController(activityItems: items(item), applicationActivities: nil)
        top.present(controller, animated: true) { done() }
        // A present UIKit refuses (the last sheet still closing) never
        // calls back, which would leave the button spinning.
        if controller.presentingViewController == nil { done() }
    }

    @MainActor
    private static func topController() -> UIViewController? {
        let scene = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        var top = scene?.keyWindow?.rootViewController
        while let next = top?.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }
}

// Under the cheat sheet: share it as a picture, and add it to Apple Wallet.
// Both quiet, both only for someone with cards saved.
struct SheetActions: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var size
    let sheet: WalletHome.Sheet

    @State private var picture: SheetPictureFile?
    @State private var making = false
    @State private var sharing = false
    @State private var pass: PKPass?
    @State private var failure: (title: String, message: String)?

    var body: some View {
        let canAddPass = PKAddPassesViewController.canAddPasses()
        VStack(spacing: 10) {
            if canAddPass {
                VStack(alignment: .leading, spacing: 6) {
                    Text(sheet.pass.note)
                    if let values = sheet.pass.values {
                        Text(values)
                    }
                }
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            let layout = size.isAccessibilitySize
                ? AnyLayout(VStackLayout(spacing: 12))
                : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
            layout {
                if canAddPass {
                    ZStack {
                        AddPassButton(dark: scheme == .dark) { Task { await addPass() } }
                            .frame(width: 136, height: 44)
                            .opacity(making ? 0.4 : 1)
                            .disabled(making)
                            .accessibilityLabel(sheet.pass.label)
                        if making { ProgressView() }
                    }
                }
                if let picture {
                    Button { share(picture) } label: {
                        Label {
                            Text(sheet.share.label)
                        } icon: {
                            if sharing { ProgressView() } else { Image(systemName: "square.and.arrow.up") }
                        }
                        .frame(minHeight: 26)
                    }
                    .buttonStyle(PlateButtonStyle())
                    .disabled(sharing)
                    .accessibilityLabel(sheet.share.accessibility)
                }
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 16)
        .task(id: "\(scheme)|\(sheet.subtitle)|\(sheet.rows.map { $0.name + $0.rate + ($0.condition ?? "") }.joined())") {
            if let png = SheetPicture.png(sheet, dark: scheme == .dark) {
                picture = SheetPictureFile(png: png, filename: sheet.share.filename)
                #if DEBUG
                // Debug builds leave the picture in the app's temporary
                // folder, for review.
                try? png.write(to: FileManager.default.temporaryDirectory.appending(path: sheet.share.filename))
                #endif
            }
        }
        .closedFromOutside($pass)
        .sheet(isPresented: Binding(get: { pass != nil }, set: { if !$0 { pass = nil } })) {
            if let pass {
                AddPassSheet(pass: pass) { self.pass = nil }
                    .ignoresSafeArea()
            }
        }
        .alert(failure?.title ?? "", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure?.message ?? "")
        }
    }

    private func share(_ picture: SheetPictureFile) {
        guard !sharing else { return }
        sharing = true
        Task { @MainActor in
            await PictureShare.present(picture, title: sheet.share.title) { sharing = false }
        }
    }

    private func addPass() async {
        guard !making else { return }
        making = true
        defer { making = false }
        do {
            guard let request = try await model.walletPass() else {
                failure = (sheet.pass.failed, "")
                return
            }
            do {
                pass = try await PassRequest.make(request)
            } catch {
                failure = (request.failed, error.localizedDescription)
            }
        } catch {
            failure = (sheet.pass.failed, error.localizedDescription)
        }
    }
}
