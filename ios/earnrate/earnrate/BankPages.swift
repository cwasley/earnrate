import SafariServices
import UIKit

// Each bank's offers page and how it's opened. Nothing else in the app holds
// a bank's address or opens one: a change to either is one line here.
enum BankPages {
    enum Way {
        case link // as any link: the bank's app may take it
        case safari // Safari, even when the bank's app claims the link
        case sheet // Safari's sheet inside earnrate, which can't see into it
    }

    static func page(_ bank: DealsBank) -> (address: String, way: Way) {
        switch bank {
        case .chase: ("https://secure.chase.com/web/auth/nav?navKey=reviewMerchantOffers&treatment=chase#/logon/logon/chaseOnline", .safari)
        // Its deals page opens only in the tab that signed in.
        case .usbank: ("https://onlinebanking.usbank.com/auth/login/", .link)
        }
    }

    // A way that fails falls back to the plain link.
    static func open(_ bank: DealsBank) {
        let (address, way) = page(bank)
        guard let link = URL(string: address) else { return }
        switch way {
        case .link:
            UIApplication.shared.open(link)
        case .safari:
            guard let forced = URL(string: "x-safari-\(address)") else {
                UIApplication.shared.open(link)
                return
            }
            UIApplication.shared.open(forced) { opened in
                if !opened { UIApplication.shared.open(link) }
            }
        case .sheet:
            guard let screen = front else {
                UIApplication.shared.open(link)
                return
            }
            screen.present(SFSafariViewController(url: link), animated: true)
        }
    }

    private static var front: UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        var screen = scene?.keyWindow?.rootViewController
        while let next = screen?.presentedViewController { screen = next }
        return screen
    }
}
