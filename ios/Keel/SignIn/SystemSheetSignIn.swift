import AuthenticationServices

/// Where a sign-in leaves the app's own code, so a test can stand in for the system's sheet.
@MainActor
protocol SignInSeam: AnyObject {
    /// Shows `address` and waits until the person is back: the address they came back to, or nil when they closed it.
    func signIn(
        at address: URL,
        from window: UIWindow
    ) async throws -> URL?
    /// Closes what is open. The wait then ends as it does when the person closes it.
    func close()
}

/// The system's own sign-in sheet. Apple's and Google's cookies live in it, so the second time can be one tap, and it
/// shares nothing with the web view.
@MainActor
final class SystemSheetSignIn: NSObject, SignInSeam, ASWebAuthenticationPresentationContextProviding {
    private struct NotShown: Error {}

    /// One showing of the sheet. It ends once, by whatever ends it first, and what iOS may still report of a closed one
    /// is that one's and not the next one's.
    @MainActor
    private final class Showing {
        var session: ASWebAuthenticationSession?
        private var waiting: CheckedContinuation<URL?, any Error>?

        init(_ waiting: CheckedContinuation<URL?, any Error>) {
            self.waiting = waiting
        }

        func end(_ result: Result<URL?, any Error>) {
            waiting?.resume(with: result)
            waiting = nil
            session = nil
        }
    }

    private let callback: ASWebAuthenticationSession.Callback
    /// The app has one window, so this may outlast the sign-in.
    private var window: UIWindow!
    private var showing: Showing?

    init(returningTo end: SignInAddresses.Return) {
        switch end {
        case .https(let host, let path): callback = .https(host: host, path: path)
        #if DEBUG
            case .scheme(let scheme, _): callback = .customScheme(scheme)
        #endif
        }
    }

    func signIn(
        at address: URL,
        from window: UIWindow
    ) async throws -> URL? {
        self.window = window
        return try await withCheckedThrowingContinuation { waiting in
            let showing = Showing(waiting)
            let session = ASWebAuthenticationSession(url: address, callback: callback) { @Sendable url, error in
                Task { @MainActor in showing.end(Self.result(url, error)) }
            }
            session.presentationContextProvider = self
            showing.session = session
            self.showing = showing
            if !session.start() { showing.end(.failure(NotShown())) }
        }
    }

    func close() {
        showing?.session?.cancel()
        showing?.end(.success(nil))
    }

    private static func result(
        _ url: URL?,
        _ error: (any Error)?
    ) -> Result<URL?, any Error> {
        if let url { return .success(url) }
        // A build the host does not name is turned away with the code of a cancel, and only then with a reason.
        let isCancel =
            (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
            && (error as NSError?)?.localizedFailureReason == nil
        return isCancel ? .success(nil) : .failure(error ?? NotShown())
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        window
    }
}
