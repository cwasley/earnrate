import SwiftUI
import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        // An extension gets the system's blue, not its own accent color.
        view.tintColor = UIColor(named: "AccentColor")
        let host = UIHostingController(rootView: ShareSheet(
            read: { [weak self] in await Self.read(self?.extensionContext) },
            close: { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) }
        ))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
    }

    // What PageReader.js made of the page, or an unsupported page when Safari
    // hands over nothing it wrote.
    private static func read(_ context: NSExtensionContext?) async -> DealsRead {
        let type = UTType.propertyList.identifier
        let providers = (context?.inputItems ?? [])
            .compactMap { ($0 as? NSExtensionItem)?.attachments }
            .joined()
        guard let provider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(type) }),
              let json = await json(from: provider, type)
        else { return .refused(DealsRefusal(reason: .unsupported)) }
        return await Task.detached { DealsReader.read(json) }.value
    }

    private static func json(from provider: NSItemProvider, _ type: String) async -> String? {
        await withCheckedContinuation { done in
            provider.loadItem(forTypeIdentifier: type) { item, _ in
                let sent = (item as? NSDictionary)?[NSExtensionJavaScriptPreprocessingResultsKey] as? NSDictionary
                done.resume(returning: sent?["json"] as? String)
            }
        }
    }
}
