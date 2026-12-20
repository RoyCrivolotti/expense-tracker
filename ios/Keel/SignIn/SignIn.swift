import UIKit

/// A sign-in of the page's, from the address it asks for to what it is told. The app opens the address and reads the
/// one it comes back to, and that is all: the page's secret and the session never reach it, it keeps nothing once it
/// has answered, and nothing here may be written to a log or to disk, since the address back carries a code.
///
/// An address comes back only from the sheet this started. One that reaches the app in any other way, such as a link
/// tapped elsewhere, has nowhere to go: the scene takes no addresses.
@MainActor
final class SignIn {
    enum Outcome: Equatable {
        case returned(handover: String)
        case refused(why: String)
        /// The person closed the sheet, or the system's question before it.
        case cancelled
    }

    enum Failure: String, Error {
        /// Not a page of exactly Apple's or Google's sign-in host.
        case badAddress = "bad-address"
        /// A sign-in, or something else of the app's, is on screen. Two sheets would race for one answer.
        case busy
        case noSheet = "no-sheet"
        case badReturn = "bad-return"
    }

    private let addresses: SignInAddresses
    private let sheet: any SignInSeam
    private let presenter: () -> UIViewController?
    private(set) var isRunning = false

    init(
        keel: URL,
        sheet: (any SignInSeam)? = nil,
        presenter: @escaping () -> UIViewController?
    ) {
        addresses = SignInAddresses(keel: keel)
        self.sheet = sheet ?? SystemSheetSignIn(returningTo: addresses.return)
        self.presenter = presenter
    }

    func run(_ authorizeUrl: String) async throws(Failure) -> Outcome {
        guard let address = addresses.opens(authorizeUrl) else { throw .badAddress }
        guard let presenter = presenter(), let window = presenter.viewIfLoaded?.window else { throw .noSheet }
        guard !isRunning, presenter.presentedViewController == nil else { throw .busy }
        isRunning = true
        defer { isRunning = false }
        let returned: URL?
        do { returned = try await sheet.signIn(at: address, from: window) } catch { throw .noSheet }
        guard let returned else { return .cancelled }
        switch addresses.reads(returned) {
        case .handover(let code): return .returned(handover: code)
        case .refused(let why): return .refused(why: why)
        case nil: throw .badReturn
        }
    }

    /// The page that asked has gone, and with it the only one that could finish: no sign-in may go on for nobody.
    func pageLeft() {
        if isRunning { sheet.close() }
    }
}

/// The `signIn` op of the channel (docs/SIGN-IN-IPHONE.md, "The page and the app").
extension SignIn {
    func answer(_ fields: [String: Any]) async throws(Channel.OpError) -> [String: Any] {
        do {
            switch try await run(fields["authorizeUrl"] as? String ?? "") {
            case .returned(let handover): return ["outcome": "returned", "handover": handover]
            case .refused(let why): return ["outcome": "refused", "why": why]
            case .cancelled: return ["outcome": "cancelled"]
            }
        } catch {
            throw Channel.OpError(error: error.rawValue)
        }
    }
}
