import SwiftUI
import WebKit

// An earnrate.dev page the app has no screen for (AppModel.openWeb). A web
// view, never a Safari view: Safari puts a bar offering this app above any
// page the app's Universal Links match or that has the App Store banner tag.
struct WebPageView: View {
    let url: URL
    @Environment(\.dismiss) private var dismiss
    @State private var page: WebKit.WebPage?
    @State private var failure: String?
    @State private var attempt = 0

    var body: some View {
        NavigationStack {
            Group {
                if let failure {
                    ContentUnavailableView {
                        Label("Couldn't open this page", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(failure).foregroundStyle(Color.inkSecondary)
                    } actions: {
                        Button("Try again") {
                            self.failure = nil
                            attempt += 1
                        }
                        .buttonStyle(AccentButtonStyle())
                    }
                } else if let page {
                    WebView(page)
                        .webViewBackForwardNavigationGestures(.enabled)
                        .webViewContentBackground(.hidden)
                        .overlay(alignment: .top) {
                            if page.isLoading { ProgressView(value: page.estimatedProgress) }
                        }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.canvas)
            .navigationTitle((page?.url ?? url).host() ?? "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
                if let page, failure == nil {
                    ToolbarItem(placement: .bottomBar) {
                        Button("Back", systemImage: "chevron.backward") {
                            if let last = page.backForwardList.backList.last { page.load(last) }
                        }
                        .disabled(page.backForwardList.backList.isEmpty)
                    }
                    ToolbarSpacer(.flexible, placement: .bottomBar)
                    ToolbarItem(placement: .bottomBar) {
                        ShareLink(item: page.url ?? url)
                    }
                }
            }
        }
        .task(id: attempt) {
            let page = page ?? open()
            var shown = false
            do {
                for try await event in page.load(url) where event == .committed { shown = true }
            } catch {
                guard !shown, !Task.isCancelled else { return }
                if case WebKit.WebPage.NavigationError.failedProvisionalNavigation(let cause) = error {
                    failure = cause.localizedDescription
                } else {
                    failure = error.localizedDescription
                }
            }
        }
    }

    private func open() -> WebKit.WebPage {
        let links = Links()
        let page = WebKit.WebPage(navigationDecider: links)
        links.page = page
        self.page = page
        return page
    }
}

// A tapped link to another site (an issuer's page, the App Store) leaves the
// app. Redirects and forms stay, so signing in to sync still works here.
private final class Links: WebKit.WebPage.NavigationDeciding {
    weak var page: WebKit.WebPage?

    func decidePolicy(
        for action: WebKit.WebPage.NavigationAction, preferences: inout WebKit.WebPage.NavigationPreferences
    ) async -> WKNavigationActionPolicy {
        guard let url = action.request.url, action.target?.isMainFrame != false else { return .allow }
        let newWindow = action.target == nil
        guard newWindow || action.navigationType == .linkActivated else { return .allow }
        let host = url.host() ?? ""
        let ours = url.scheme == "https" && (host == "earnrate.dev" || host.hasSuffix(".earnrate.dev"))
        if !ours {
            await UIApplication.shared.open(url)
            return .cancel
        }
        guard newWindow else { return .allow }
        page?.load(action.request)
        return .cancel
    }
}
