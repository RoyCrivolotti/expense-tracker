import Foundation

/// Keel's report asks to print with `window.print()`, which a web view in an app ignores. The app answers it with the
/// system's print sheet, for Keel's own page only (`Routing.acceptsMessage`) and only from a person's tap, so a page that
/// calls it in a loop cannot keep the sheet coming back.
enum Printing {
    static let message = "print"

    /// Put in the page's own world before its scripts run: `window.print` posts to the app instead.
    static let pageScript = """
        window.print = () => window.webkit.messageHandlers.\(message).postMessage(null)
        """

    static func allowed(
        acceptsMessage: Bool,
        secondsSinceTouch: TimeInterval?
    ) -> Bool {
        guard acceptsMessage, let secondsSinceTouch else { return false }
        return secondsSinceTouch >= 0 && secondsSinceTouch <= Leaving.touchWindow
    }
}
