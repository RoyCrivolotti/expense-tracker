import Foundation

/// What the app does with an address the web view is asked to open.
enum Route: Equatable {
    /// Keel's own page: the web view loads it.
    case stay
    /// A file: saved by the web view and handed to the share sheet, with Keel left on screen.
    case download
    /// Another website: Safari opens it, so nobody is left on another site inside the app with no way back. Whether it
    /// opens at once, after asking, or only when the person chooses is `Leaving`'s decision.
    case openInSafari
    /// The sign-in service's page. See `SignInSeam`.
    case signIn
    /// Refused: nothing loads and nothing opens.
    case ignore
}

/// The facts about one request that decide its route, taken from a `WKNavigationAction` so the rules can be tested
/// without a web view.
struct NavigationRequest: Equatable {
    var url: URL?
    /// False for a frame inside the page.
    var isMainFrame: Bool = true
    /// A link with `target="_blank"` or a `window.open`: the page asked for a window the app does not have.
    var opensNewWindow: Bool = false
    /// WebKit's "a link was activated". A script's `a.click()` is reported the same way, so this is not proof that a
    /// person touched anything; `Leaving` decides that from the app's own record of touches.
    var isLinkTap: Bool = false
    /// A link with the `download` attribute.
    var asksToDownload: Bool = false
}

/// The decision of where every address goes, in one place.
enum Routing {
    /// Keel signs people in through Cloudflare Access, whose page is on the account's own subdomain of this domain.
    static let signInDomain = "cloudflareaccess.com"

    static func route(
        _ request: NavigationRequest,
        keel: URL
    ) -> Route {
        guard let url = request.url, let scheme = url.scheme?.lowercased() else { return .ignore }
        switch scheme {
        case "about", "javascript":
            return request.opensNewWindow ? .ignore : .stay
        case "blob", "data":
            // A file Keel's own script built, such as a receipt it has not uploaded yet. Shown in place it would
            // cover Keel with no way back; a frame inside the page is the page's own business.
            return request.isMainFrame || request.opensNewWindow || request.asksToDownload ? .download : .stay
        case "http", "https":
            break
        default:
            // Another app's address (mail, phone, Maps, Shortcuts, files) never opens: Keel's web app links to none, and
            // a script can click a link as well as a person can.
            return .ignore
        }
        if isKeel(url, keel: keel) {
            // A new window of Keel's own loads in place: `isDownload` turns it into a file when the answer is not a
            // page, such as a PDF receipt, so it neither covers Keel nor reaches Safari, which has no session.
            return request.asksToDownload ? .download : .stay
        }
        // Another site never runs inside the web view, not even in a frame: a frame could reach the app's handlers.
        if !request.isMainFrame && !request.opensNewWindow { return .ignore }
        if isSignIn(url) { return .signIn }
        return .openInSafari
    }

    /// Whether a response the web view was about to show is a file to download instead: one the server marks as an
    /// attachment, one the web view cannot show, or anything but a page in answer to a new window of Keel's own.
    static func isDownload(
        contentDisposition: String?,
        canShowType: Bool,
        mimeType: String? = nil,
        answersNewWindow: Bool = false
    ) -> Bool {
        if !canShowType { return true }
        if answersNewWindow && mimeType?.lowercased() != "text/html" { return true }
        guard let disposition = contentDisposition?.trimmingCharacters(in: .whitespaces).lowercased() else {
            return false
        }
        return disposition == "attachment" || disposition.hasPrefix("attachment;")
    }

    /// Same scheme, host and port: the address the app was built for.
    static func isKeel(
        _ url: URL,
        keel: URL
    ) -> Bool {
        isKeel(scheme: url.scheme, host: url.host, port: url.port, keel: keel)
    }

    /// The same, for a page's origin as WebKit reports it (`WKSecurityOrigin`, where 0 is the usual port).
    static func isKeel(
        scheme: String?,
        host: String?,
        port: Int?,
        keel: URL
    ) -> Bool {
        guard let scheme = scheme?.lowercased(), let host = host?.lowercased() else { return false }
        return scheme == keel.scheme?.lowercased()
            && host == keel.host?.lowercased()
            && effectivePort(port, scheme: scheme) == effectivePort(keel.port, scheme: scheme)
    }

    /// Whether a message from the page may reach a native handler: only from Keel's own address, in the main frame.
    /// Every handler checks this first.
    static func acceptsMessage(
        isMainFrame: Bool,
        scheme: String?,
        host: String?,
        port: Int?,
        keel: URL
    ) -> Bool {
        isMainFrame && isKeel(scheme: scheme, host: host, port: port, keel: keel)
    }

    static func isSignIn(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", let host = url.host?.lowercased() else { return false }
        return host.hasSuffix("." + signInDomain)
    }

    private static func effectivePort(
        _ port: Int?,
        scheme: String
    ) -> Int? {
        if let port, port != 0 { return port }
        switch scheme {
        case "http": return 80
        case "https": return 443
        default: return nil
        }
    }
}
