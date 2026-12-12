import Foundation

/// When the app covers the web view with its own "cannot reach Keel" screen.
enum LoadFailure {
    /// How long a start may go without Keel drawing before the screen appears anyway: a load that never finishes and
    /// never fails, or one sent somewhere else, must not leave the person on the opening mark. Keel's service worker
    /// answers from the saved copy well within this when the network does not.
    static let firstDrawLimit: TimeInterval = 20

    /// Any failure before Keel has drawn, whatever its cause (no network, a certificate the phone does not trust, a
    /// connection dropped half way), except a load that was cancelled or became a download. Once Keel has drawn it
    /// deals with the network itself, and a later load that fails leaves the page on screen.
    static func showsUnreachable(
        _ error: Error,
        hasDrawn: Bool
    ) -> Bool {
        if hasDrawn { return false }
        let error = error as NSError
        if error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled { return false }
        // WebKit's "frame load interrupted": what a load that became a download, or was refused, ends with.
        if error.domain == "WebKitErrorDomain" && error.code == 102 { return false }
        return true
    }

    /// An answer with an error status before Keel has drawn (a failed deploy, a server error): an error page in its
    /// place would stay there with no way to try again.
    static func showsUnreachable(
        status: Int,
        hasDrawn: Bool
    ) -> Bool {
        !hasDrawn && status >= 400
    }

    /// What the app does with an answer for the page itself, from Keel's own address. Before Keel has drawn, an error
    /// or a file in place of Keel's page ends on the app's screen; after, an error page never replaces Keel, which stays
    /// as it was while the app says what happened.
    static func answer(
        status: Int,
        isFile: Bool,
        hasDrawn: Bool
    ) -> PageAnswer {
        if status >= 400 { return hasDrawn ? .keepPage : .screen(.serverError) }
        if isFile && !hasDrawn { return .screen(.serverError) }
        return .show
    }
}

enum PageAnswer: Equatable {
    /// Shown, or downloaded if it is a file.
    case show
    case screen(Unreachable)
    /// Refused: Keel stays on screen as it was, and the app says the page could not be opened.
    case keepPage
}

/// Whether Keel has drawn. Only Keel's own signal counts (`ShellViewController.reportFirstDrawing`): a page can load
/// and draw nothing, when its scripts fail to arrive.
struct FirstDraw {
    private(set) var hasDrawn = false

    mutating func drew() {
        hasDrawn = true
    }

    /// The page finished loading. Returns whether that alone shows it.
    mutating func pageFinished() -> Bool {
        false
    }

    /// The time limit ran out: whether the "can't be reached" screen shows.
    func timeLimitReached() -> Bool {
        !hasDrawn
    }
}

