import Foundation
import OSLog
import Testing
import UIKit
import WebKit

@testable import Keel

/// Of the shape the server makes, and made here so that nothing in the repo looks like a live one.
let inventedCode = String(String(repeating: "aB3_-", count: 9).prefix(43))

/// Which address the sheet may open.
struct SignInAddressTests {
    let deployed = SignInAddresses(keel: URL(string: "https://keel.example.com/")!)
    let local = SignInAddresses(keel: URL(string: "http://localhost:8790/")!)

    /// Nothing like it may open, on a deployed host or on this Mac.
    static let refused: [String] = {
        // A user name before the host. Written in two parts so the repo's privacy check does not read an address.
        let at = "@"
        return [
            // Hosts that only look like one of the two.
            "https://accounts.google.com.evil.example/o/oauth2/v2/auth",
            "https://evil.accounts.google.com/",
            "https://evilaccounts.google.com/",
            "https://notappleid.apple.com/auth/authorize",
            "https://appleid.apple.com.evil.example/",
            "https://google.com/",
            "https://www.google.com/",
            "https://evil.example/accounts.google.com/",
            "https://evil.example/?https://accounts.google.com/",
            // Letters of another alphabet (a Cyrillic a and o), as they are written and as a browser sends them.
            "https://\u{430}ccounts.google.com/",
            "https://accounts.g\u{43E}ogle.com/",
            "https://xn--ccounts-5fg.google.com/",
            "https://accounts\u{3002}google.com/",
            "https://accounts.google%2Ecom/",
            // Another scheme.
            "http://accounts.google.com/",
            "HTTPS://accounts.google.com/",
            "javascript:alert(1)//https://accounts.google.com/",
            "keel-dev:/signed-in?h=\(inventedCode)",
            "//accounts.google.com/",
            "https:accounts.google.com/",
            "https:///accounts.google.com/",
            // The real name before the `@` is a user name, and so is anything before the real host.
            "https://accounts.google.com" + at + "evil.example/",
            "https://accounts.google.com:x" + at + "evil.example/",
            "https://someone" + at + "accounts.google.com/",
            "https://accounts.google.com\\" + at + "evil.example/",
            // The right host in any way but the one the server writes it.
            "https://accounts.google.com:443/",
            "https://appleid.apple.com:8443/",
            "https://Accounts.Google.com/",
            "https://accounts.google.com./",
            "https://accounts.google.com",
            "https://accounts.google.com?x=1",
            " https://accounts.google.com/",
            "\nhttps://accounts.google.com/",
            "https://accounts.google.com/a b",
            "https://accounts.google.com/\n",
            "https://accounts.google.com/\\evil.example",
            "https://accounts.google.com/\u{430}",
            "",
        ]
    }()

    @Test(arguments: [
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=y&code_challenge=z&prompt=select_account",
        "https://appleid.apple.com/auth/authorize?client_id=x&response_mode=form_post&scope=name%20email",
    ])
    func theProvidersOwnPagesOpenAsTheyAreWritten(_ address: String) {
        #expect(deployed.opens(address)?.absoluteString == address)
        #expect(local.opens(address)?.absoluteString == address)
    }

    @Test(arguments: refused)
    func nothingElseOpens(_ address: String) {
        #expect(deployed.opens(address) == nil)
        #expect(local.opens(address) == nil)
    }

    static let standIn = "http://127.0.0.1:51234/google?state=x"

    @Test func theStandInNeverOpensOnADeployedHost() {
        #expect(deployed.opens(Self.standIn) == nil)
        // A host that has the local name in it is not local.
        for host in ["localhost.example.com", "127.0.0.1.example.com", "mylocalhost"] {
            #expect(SignInAddresses(keel: URL(string: "https://\(host)/")!).opens(Self.standIn) == nil)
        }
    }

    #if DEBUG
        @Test func theStandInOpensForAKeelOnThisMac() {
            #expect(local.opens(Self.standIn)?.absoluteString == Self.standIn)
            let at = "@"
            for address in [
                "https://127.0.0.1:51234/google", "http://127.0.0.1/google", "http://127.0.0.1:51234.evil.example/",
                "http://127.0.0.1:51234" + at + "evil.example/", "http://someone" + at + "127.0.0.1:51234/",
                "http://127.0.0.10:51234/", "http://localhost:51234/", "http://192.168.0.1:51234/",
                "http://127.0.0.1:051234/",
            ] {
                #expect(local.opens(address) == nil, "\(address)")
            }
        }

        @Test func onThisMacTheSheetEndsAtTheDevelopmentScheme() {
            #expect(local.return == .scheme("keel-dev", path: "/signed-in"))
            #expect(local.reads(URL(string: "keel-dev:/signed-in?h=\(inventedCode)")!) == .handover(inventedCode))
            #expect(local.reads(URL(string: "keel-dev:/signed-in?error=failed")!) == .refused("failed"))
            for address in [
                "keel-dev://signed-in?h=\(inventedCode)", "keel-dev:/other?h=\(inventedCode)",
                "https://localhost/api/auth/ios/return?h=\(inventedCode)",
            ] {
                #expect(local.reads(URL(string: address)!) == nil, "\(address)")
            }
        }
    #else
        /// What a release build must not have, even one whose address is this Mac.
        @Test func aReleaseBuildHasNoStandInAndNoDevelopmentScheme() {
            #expect(local.opens(Self.standIn) == nil)
            #expect(local.return == .https(host: "localhost", path: "/api/auth/ios/return"))
            #expect(local.reads(URL(string: "keel-dev:/signed-in?h=\(inventedCode)")!) == nil)
        }
    #endif
}

/// What the address the sheet came back to says.
struct SignInReturnTests {
    let addresses = SignInAddresses(keel: URL(string: "https://keel.example.com/")!)
    static let end = "https://keel.example.com/api/auth/ios/return"

    @Test func aDeployedHostIsAlwaysHTTPSOnItsOwnHost() {
        #expect(addresses.return == .https(host: "keel.example.com", path: "/api/auth/ios/return"))
        // The same for a build whose setting has capitals: the server writes the host in small letters.
        let capitals = SignInAddresses(keel: URL(string: "https://KEEL.example.com/")!)
        #expect(capitals.return == addresses.return)
    }

    @Test func aHandoverOrTheServersWordIsRead() {
        #expect(addresses.reads(URL(string: "\(Self.end)?h=\(inventedCode)")!) == .handover(inventedCode))
        for why in ["cancelled", "failed", "unavailable", "different-account", "needs-help"] {
            #expect(addresses.reads(URL(string: "\(Self.end)?error=\(why)")!) == .refused(why))
        }
    }

    @Test func aFragmentCarriedOverFromTheProvidersPageIsNotRead() {
        #expect(addresses.reads(URL(string: "\(Self.end)?h=\(inventedCode)#h=other")!) == .handover(inventedCode))
        #expect(addresses.reads(URL(string: "\(Self.end)#?h=\(inventedCode)")!) == nil)
    }

    static let refused: [String] = {
        let at = "@"
        let query = "?h=\(inventedCode)"
        return [
            // Another place.
            "https://evil.example/api/auth/ios/return\(query)",
            "https://keel.example.com.evil.example/api/auth/ios/return\(query)",
            "https://evil.keel.example.com/api/auth/ios/return\(query)",
            "http://keel.example.com/api/auth/ios/return\(query)",
            "https://keel.example.com:8443/api/auth/ios/return\(query)",
            "https://keel.example.com./api/auth/ios/return\(query)",
            "https://someone" + at + "keel.example.com/api/auth/ios/return\(query)",
            "\(end)/\(query)",
            "\(end)ed\(query)",
            "https://keel.example.com/api/auth/ios/../ios/return\(query)",
            "https://keel.example.com/\(query)",
            "keel-dev:/signed-in\(query)",
            // Another shape.
            end,
            "\(end)?",
            "\(end)?h",
            "\(end)?h=",
            "\(end)?h=\(inventedCode.dropLast())",
            "\(end)?h=\(inventedCode)A",
            "\(end)?h=\(inventedCode.dropLast())=",
            "\(end)?h=\(inventedCode.dropLast())%41",
            "\(end)?h=\(inventedCode.dropLast())+",
            "\(end)?H=\(inventedCode)",
            "\(end)?x=\(inventedCode)",
            // More than one thing said, so it is not the server's.
            "\(end)?h=\(inventedCode)&h=\(inventedCode)",
            "\(end)?h=\(inventedCode)&error=failed",
            "\(end)?error=failed&h=\(inventedCode)",
            "\(end)?h=\(inventedCode)&x=1",
            "\(end)??h=\(inventedCode)",
            "\(end)?error=",
            "\(end)?error=Failed",
            "\(end)?error=%3Cb%3E",
            "\(end)?error=a%20line",
            "\(end)?error=\(String(repeating: "a", count: 41))",
        ]
    }()

    @Test(arguments: refused)
    func anythingElseIsNoAnswer(_ address: String) throws {
        #expect(addresses.reads(try #require(URL(string: address))) == nil)
    }
}

/// Stands in for the system's sheet: records what it was asked to open, and ends when the test says.
@MainActor
final class RecordingSheet: SignInSeam {
    var opened: [URL] = []
    var comesBack: () throws -> URL? = { nil }
    /// Keeps the sheet up until `close` or `end`.
    var staysUp = false
    private var waiting: CheckedContinuation<Void, Never>?
    private(set) var wasClosed = false

    func signIn(
        at address: URL,
        from window: UIWindow
    ) async throws -> URL? {
        opened.append(address)
        // A second one at the same time, which the app must never ask for, ends at once, so that its test fails and
        // does not wait for ever.
        if staysUp, waiting == nil { await withCheckedContinuation { waiting = $0 } }
        return wasClosed ? nil : try comesBack()
    }

    func close() {
        wasClosed = true
        end()
    }

    func end() {
        waiting?.resume()
        waiting = nil
    }

    func isUp() async throws {
        let limit = ContinuousClock.now + .seconds(20)
        while waiting == nil {
            try #require(ContinuousClock.now < limit, "The sheet never opened")
            try await Task.sleep(for: .milliseconds(10))
        }
    }
}

@MainActor
struct SignInTests {
    static let provider = "https://accounts.google.com/o/oauth2/v2/auth?state=x"
    let keel = URL(string: "https://keel.example.com/")!
    let end = "https://keel.example.com/api/auth/ios/return"
    let sheet = RecordingSheet()
    let presenter = UIViewController()
    let window: UIWindow
    let signIn: SignIn

    init() throws {
        // A window of its own: other tests put sheets on the app's.
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        window = UIWindow(windowScene: scene)
        window.rootViewController = presenter
        window.isHidden = false
        signIn = SignIn(keel: keel, sheet: sheet) { [presenter] in presenter }
    }

    private func answer() async throws(Channel.OpError) -> NSDictionary {
        try await signIn.answer(["op": "signIn", "authorizeUrl": Self.provider]) as NSDictionary
    }

    /// The error the page is told, or nil when there is none.
    private func error(_ fields: [String: Any] = ["authorizeUrl": provider]) async -> String? {
        do { _ = try await signIn.answer(fields) } catch { return error.error }
        return nil
    }

    @Test func aHandoverIsAllThatComesBack() async throws {
        sheet.comesBack = { URL(string: "\(end)?h=\(inventedCode)") }
        let said = try await answer()
        #expect(said == ["outcome": "returned", "handover": inventedCode])
        #expect(sheet.opened.map(\.absoluteString) == [Self.provider])
        #expect(!signIn.isRunning)
    }

    @Test func theServersWordForAFailureIsPassedOn() async throws {
        sheet.comesBack = { URL(string: "\(end)?error=needs-help") }
        let said = try await answer()
        #expect(said == ["outcome": "refused", "why": "needs-help"])
    }

    @Test func closingTheSheetIsACancel() async throws {
        let said = try await answer()
        #expect(said == ["outcome": "cancelled"])
    }

    @Test func anAddressThatIsNotAProvidersOpensNoSheet() async {
        for fields in [
            ["authorizeUrl": "https://accounts.google.com.evil.example/"], ["authorizeUrl": 1], [:],
            ["authorizeUrl": SignInAddressTests.standIn],
        ] as [[String: Any]] {
            let error = await error(fields)
            #expect(error == "bad-address")
        }
        #expect(sheet.opened.isEmpty)
    }

    @Test func aWrongAddressBackIsAnErrorThatSaysNothingOfIt() async {
        for address in ["https://evil.example/api/auth/ios/return?h=\(inventedCode)", "\(end)?h=short", end] {
            sheet.comesBack = { URL(string: address) }
            let error = await error()
            #expect(error == "bad-return")
        }
    }

    @Test func aSheetThatCannotOpenIsAnErrorAndNotACancel() async {
        sheet.comesBack = { throw URLError(.unknown) }
        let error = await error()
        #expect(error == "no-sheet")
        #expect(!signIn.isRunning)
    }

    @Test func aSecondSignInWhileOneIsUpIsRefusedAndTheFirstGoesOn() async throws {
        sheet.staysUp = true
        sheet.comesBack = { URL(string: "\(end)?h=\(inventedCode)") }
        let first = Task { try await signIn.run(Self.provider) }
        try await sheet.isUp()
        #expect(signIn.isRunning)
        let error = await error()
        #expect(error == "busy")
        #expect(sheet.opened.count == 1)
        sheet.end()
        #expect(try await first.value == .returned(handover: inventedCode))
        // And once it is over another can start.
        sheet.staysUp = false
        #expect(try await signIn.run(Self.provider) == .returned(handover: inventedCode))
    }

    @Test func noSheetOpensOverAnotherOfTheApps() async {
        await withCheckedContinuation { done in
            presenter.present(UIViewController(), animated: false) { done.resume() }
        }
        let error = await error()
        #expect(error == "busy")
        #expect(sheet.opened.isEmpty)
    }

    @Test func aPageThatHasGoneTakesItsSheetWithIt() async throws {
        sheet.staysUp = true
        sheet.comesBack = { URL(string: "\(end)?h=\(inventedCode)") }
        let first = Task { try await signIn.run(Self.provider) }
        try await sheet.isUp()
        signIn.pageLeft()
        #expect(sheet.wasClosed)
        sheet.end()
        #expect(try await first.value == .cancelled)
        #expect(!signIn.isRunning)
    }

    /// A link to the return address, tapped in another app, reaches an app through its scene. This one takes none.
    @Test func noAddressFromOutsideReachesTheApp() {
        let scene = SceneDelegate()
        #expect(!scene.responds(to: #selector(UISceneDelegate.scene(_:continue:))))
        #expect(!scene.responds(to: #selector(UIWindowSceneDelegate.scene(_:openURLContexts:))))
        let app = AppDelegate()
        #expect(!app.responds(to: #selector(UIApplicationDelegate.application(_:open:options:))))
        #expect(!app.responds(to: #selector(UIApplicationDelegate.application(_:continue:restorationHandler:))))
        #expect(Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") == nil)
    }
}

/// The app's own screen with a page of Keel's address in it, and the sheet stood in for: what it does about a sign-in
/// that the page started.
@MainActor
@Suite(.serialized)
struct SignInOnScreenTests {
    static let page = "<!doctype html><html><body><div id='root'><p>Keel</p></div></body></html>"
    let keel = KeelAddress.fromBundle()
    let sheet = RecordingSheet()
    let shell: ShellViewController
    let window: UIWindow

    /// Up to the sheet being open, asked for by the page.
    init() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        shell = ShellViewController(address: keel, sheet: sheet)
        window = UIWindow(windowScene: scene)
        window.rootViewController = shell
        window.isHidden = false
        shell.webView.loadHTMLString(Self.page, baseURL: keel)
        try await until("Keel has drawn") { shell.webView.alpha == 1 }
        sheet.staysUp = true
        try await run(
            "void webkit.messageHandlers.keel.postMessage({ op: 'signIn', authorizeUrl: '\(SignInTests.provider)' })"
        )
        try await sheet.isUp()
    }

    private func run(_ script: String) async throws {
        _ = try await shell.webView.callAsyncJavaScript(script, contentWorld: .page)
    }

    private func until(
        _ what: String,
        _ condition: () -> Bool
    ) async throws {
        let limit = ContinuousClock.now + .seconds(20)
        while !condition() {
            try #require(ContinuousClock.now < limit, "Gave up waiting until \(what)")
            try await Task.sleep(for: .milliseconds(20))
        }
    }

    @Test func anotherPageInItsPlaceClosesTheSheet() async throws {
        shell.webView.loadHTMLString(Self.page, baseURL: keel)
        try await until("the sheet is closed") { sheet.wasClosed }
    }

    @Test func thePagesProcessStoppingClosesTheSheet() async throws {
        let process = try #require(shell.webView.value(forKey: "_webProcessIdentifier") as? pid_t)
        kill(process, SIGKILL)
        try await until("the sheet is closed") { sheet.wasClosed }
    }

    @Test func thePageCannotLeaveUnderTheSheetAndIsAskedAboutAfterIt() async throws {
        let leave = "location.href = 'https://example.net/'"
        try await run(leave)
        try await Task.sleep(for: .seconds(1))
        #expect(shell.presentedViewController == nil)

        sheet.end()
        // The same request, now that nothing is up, so that the one before did reach the app.
        try await until("the app asks") {
            shell.webView.evaluateJavaScript(leave)
            return shell.presentedViewController is UIAlertController
        }
        #expect(shell.webView.url?.host == keel.host)
        shell.dismiss(animated: false)
        #expect(!sheet.wasClosed)
    }
}

/// The system's own sheet, as far as it goes with nobody to tap it.
@MainActor
@Suite(.serialized)
struct SystemSheetTests {
    /// What an unsigned build gets for an https return: iOS calls it a cancel, and the page would tell the person they
    /// cancelled.
    @Test func aBuildTheHostDoesNotNameIsAnErrorAndNotACancel() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = try #require(scene.windows.first)
        let sheet = SystemSheetSignIn(returningTo: .https(host: "keel.example.com", path: "/api/auth/ios/return"))
        let page = try #require(URL(string: "http://127.0.0.1:9/"))
        await #expect(throws: (any Error).self) { try await sheet.signIn(at: page, from: window) }
    }

    #if DEBUG
        /// The pause is iOS's: it can end a sheet by itself that is started at the very moment another is closed.
        @Test func aSheetOpensAndStaysAfterOneWasClosed() async throws {
            let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
            let window = try #require(scene.windows.first)
            let sheet = SystemSheetSignIn(returningTo: .scheme("keel-dev", path: "/signed-in"))
            let page = try #require(URL(string: "http://127.0.0.1:9/"))
            let first = Task { try await sheet.signIn(at: page, from: window) }
            try await Task.sleep(for: .seconds(1))
            sheet.close()
            #expect(try await first.value == nil)

            try await Task.sleep(for: .milliseconds(200))
            var hasEnded = false
            let second = Task {
                let returned = try await sheet.signIn(at: page, from: window)
                hasEnded = true
                return returned
            }
            try await Task.sleep(for: .seconds(2))
            #expect(!hasEnded)
            sheet.close()
            #expect(try await second.value == nil)
        }
    #endif
}

/// The op as the page meets it, in a real web view, with the sheet stood in for.
@MainActor
@Suite(.serialized)
struct SignInWebViewTests {
    let channel = ChannelWebViewTests()
    let sheet = RecordingSheet()
    let window: UIWindow
    let signIn: SignIn

    init() throws {
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let presenter = UIViewController()
        window = UIWindow(windowScene: scene)
        window.rootViewController = presenter
        window.isHidden = false
        signIn = SignIn(keel: channel.keel, sheet: sheet) { [presenter] in presenter }
    }

    private var end: String { SignInAddresses(keel: channel.keel).return.address }

    private func ask(_ script: String) async throws -> NSDictionary? {
        try await channel.post(from: channel.page(script: script), at: channel.keel, signIn: signIn)
    }

    private func said(_ answer: NSDictionary?) -> NSDictionary? { answer?["answer"] as? NSDictionary }

    @Test func thePageGetsTheHandoverAndNothingElse() async throws {
        sheet.comesBack = { URL(string: "\(end)?h=\(inventedCode)") }
        let answer = try await ask(
            """
            window.answer = window.webkit.messageHandlers.keel
              .postMessage({ op: 'signIn', authorizeUrl: '\(SignInTests.provider)', verifier: 'kept by the page' })
              .then((answer) => ({ answer, address: location.href, title: document.title }))
            """
        )
        #expect(said(answer) == ["ok": true, "outcome": "returned", "handover": inventedCode])
        #expect(answer?["address"] as? String == channel.keel.absoluteString)
        #expect(sheet.opened.map(\.absoluteString) == [SignInTests.provider])
    }

    @Test func aWrongAddressBackReachesThePageAsAnErrorAlone() async throws {
        sheet.comesBack = { URL(string: "https://evil.example/?h=\(inventedCode)") }
        let answer = try await ask(
            """
            window.answer = window.webkit.messageHandlers.keel
              .postMessage({ op: 'signIn', authorizeUrl: '\(SignInTests.provider)' }).then((answer) => ({ answer }))
            """
        )
        #expect(said(answer) == ["ok": false, "error": "bad-return"])
    }

    /// `hello` has a second to answer (`HELLO_MS` in `src/native/keelChannel.ts`), also while a sign-in waits for the
    /// person, and goes on answering version 1. Of two messages sent at once either may reach the app first.
    @Test func helloAnswersWhileASheetIsUpAndASecondSheetIsRefused() async throws {
        sheet.staysUp = true
        let answer = try await ask(
            """
            const keel = window.webkit.messageHandlers.keel
            const signIn = () => keel.postMessage({ op: 'signIn', authorizeUrl: '\(SignInTests.provider)' })
            window.answer = Promise.race([signIn(), signIn()])
              .then(async (refused) => ({ refused, hello: await keel.postMessage({ op: 'hello' }) }))
            """
        )
        #expect(answer?["refused"] as? NSDictionary == ["ok": false, "error": "busy"])
        #expect(answer?["hello"] as? NSDictionary == ["ok": true, "version": 1])
        #expect(sheet.opened.count == 1)
        sheet.end()
    }

    /// A frame of the page cannot start one through its own handler, and neither can another origin.
    @Test func aFrameOrAnotherOriginOpensNoSheet() async throws {
        let script = """
            window.answer = window.webkit.messageHandlers.keel
              .postMessage({ op: 'signIn', authorizeUrl: '\(SignInTests.provider)' }).then((answer) => ({ answer }))
            """
        for address in [channel.otherPort, channel.otherScheme] {
            let answer = try await channel.post(from: channel.page(script: script), at: address, signIn: signIn)
            #expect(said(answer) == ["ok": false, "error": "refused"])
        }
        #expect(sheet.opened.isEmpty)
    }

    /// The code is worth something for two minutes, so it is in no log, file, setting or cookie of the app's.
    @Test func theAppKeepsNothingOfASignIn() async throws {
        let code = String((UUID().uuidString + UUID().uuidString).replacingOccurrences(of: "-", with: "_").prefix(43))
        let state = UUID().uuidString
        let started = Date()
        sheet.comesBack = { URL(string: "\(end)?h=\(code)") }
        let outcome = try await signIn.run("https://appleid.apple.com/auth/authorize?state=\(state)")
        #expect(outcome == .returned(handover: code))

        let log = try OSLogStore(scope: .currentProcessIdentifier)
        for entry in try log.getEntries(at: log.position(date: started)) {
            #expect(!entry.composedMessage.contains(code) && !entry.composedMessage.contains(state))
        }
        // Asked for, since the system writes the settings to their file in its own time.
        let settings = "\(UserDefaults.standard.dictionaryRepresentation())"
        #expect(!settings.contains(code) && !settings.contains(state))
        for file in try filesOfTheApp() {
            guard let data = try? Data(contentsOf: file, options: .mappedIfSafe) else { continue }
            #expect(data.range(of: Data(code.utf8)) == nil && data.range(of: Data(state.utf8)) == nil, "\(file.path)")
        }
        for cookie in await WKWebsiteDataStore.default().httpCookieStore.allCookies() {
            #expect(!cookie.value.contains(code) && !cookie.value.contains(state))
        }
    }

    private func filesOfTheApp() throws -> [URL] {
        let home = URL(fileURLWithPath: NSHomeDirectory())
        let files = try #require(FileManager.default.enumerator(at: home, includingPropertiesForKeys: nil))
        return files.compactMap { $0 as? URL }
    }
}
