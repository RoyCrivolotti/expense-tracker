import Foundation

/// Whether the app may take the person out of it, to another site in Safari, without asking. WebKit
/// reports a script's click on a link exactly as it reports a person's, so the proof of a touch is the app's own record
/// of the last time a finger left the screen (`TouchRecorder`).
enum Leaving: Equatable {
    /// Leave now: the person touched the screen a moment ago.
    case go
    /// Ask the person first: nothing touched the screen, so a script may be sending them away.
    case ask
    /// Drop the request without a word: the person has just told this page to stay, and nothing touched the screen, or
    /// they are signing in, in the system's sheet over it.
    case drop
    /// Keel has not drawn: the page was sent elsewhere at launch (a network's sign-in page, a sign-in redirect). The app
    /// says so on its own screen and leaves only when the person chooses to, so a return to the app never throws them
    /// out again.
    case hold

    /// How long after a touch a navigation still counts as the person's.
    static let touchWindow: TimeInterval = 1

    /// After the person answers Stay, how long requests to leave with no touch behind them are dropped. Without it, a
    /// page that asks in a loop asks again at once.
    static let quietAfterStay: TimeInterval = 30

    static func decide(
        hasDrawn: Bool,
        isSigningIn: Bool,
        secondsSinceTouch: TimeInterval?,
        secondsSinceStay: TimeInterval? = nil
    ) -> Leaving {
        if !hasDrawn { return .hold }
        // The tap that started the sign-in is still recent as its sheet comes up, and the page has nowhere to go: what
        // it waits for is the sheet.
        if isSigningIn { return .drop }
        // Once told to stay, the page has shown it asks by itself, so a touch it may have waited for proves nothing: a
        // request with a touch behind it is asked about, one without is dropped for a while, then asked about.
        if let secondsSinceStay {
            if let secondsSinceTouch, secondsSinceTouch >= 0, secondsSinceTouch <= touchWindow { return .ask }
            return secondsSinceStay < quietAfterStay ? .drop : .ask
        }
        guard let secondsSinceTouch, secondsSinceTouch >= 0, secondsSinceTouch <= touchWindow else { return .ask }
        return .go
    }
}

/// A new window of Keel's own that the web view loads in place. The first main-frame answer after it began is its
/// answer, whatever address it ended at: a redirect does not change whose answer it is.
struct NewWindowLoad {
    private var pending = false

    mutating func began() {
        pending = true
    }

    mutating func answers(isMainFrame: Bool) -> Bool {
        guard isMainFrame, pending else { return false }
        pending = false
        return true
    }
}
