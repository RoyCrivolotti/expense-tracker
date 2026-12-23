import Foundation
import Network
import Testing
import UIKit
import WebKit

@testable import Keel

/// Stands in for StoreKit: records what it was asked, and answers what the test says when the test says.
@MainActor
final class RecordingStore: StoreSeam {
    var mayBuy = true
    var isRunningFor: [String] = []
    var held: [String] = []
    var ends: Result<Purchases.Outcome, Purchases.Failure> = .success(.cancelled)
    var restores: Result<[String], Purchases.Failure> = .success([])
    /// Keeps whatever opens up until `end`, or `close` when nothing is in Apple's hands.
    var staysUp = false
    /// Keeps Apple from saying what is running until `end`.
    var askingStaysUp = false
    var hasPurchaseInHand = false
    /// Every call that puts something on screen, and every one that changes something.
    private(set) var calls: [String] = []
    private(set) var tags: [String] = []
    private(set) var wasClosed = false
    private var waiting: CheckedContinuation<Void, Never>?

    func running() async -> [String] {
        await stay(askingStaysUp)
        return isRunningFor
    }

    func open(
        tag: String,
        over presenter: UIViewController
    ) async throws(Purchases.Failure) -> Purchases.Outcome {
        calls.append("open")
        tags.append(tag)
        await stay(staysUp)
        return try ends.get()
    }

    func close() {
        wasClosed = true
        if !hasPurchaseInHand { end() }
    }

    func restore() async throws(Purchases.Failure) -> [String] {
        calls.append("restore")
        await stay(staysUp)
        return try restores.get()
    }

    func unfinished() async -> [String] { held }

    func acknowledge(_ id: String) async throws(Purchases.Failure) {
        calls.append("acknowledge \(id)")
        guard let index = held.firstIndex(of: id) else { throw .notHeld }
        held.remove(at: index)
    }

    func manage(in scene: UIWindowScene) async throws(Purchases.Failure) {
        calls.append("manage")
        await stay(staysUp)
    }

    /// A second one at the same time, which the app must never ask for, ends at once, so that its test fails and does
    /// not wait for ever.
    private func stay(_ up: Bool) async {
        if up, waiting == nil { await withCheckedContinuation { waiting = $0 } }
    }

    func end() {
        waiting?.resume()
        waiting = nil
    }

    func isUp() async throws {
        let limit = ContinuousClock.now + .seconds(20)
        while waiting == nil {
            try #require(ContinuousClock.now < limit, "Nothing ever opened")
            try await Task.sleep(for: .milliseconds(10))
        }
    }
}

/// Waits for something that ought to end, and fails rather than waiting for ever when the rule that ends it is missing:
/// on CI a wait that never ends runs until the job's own limit, with no test named.
@MainActor
func inTime<T>(
    within limit: Duration = .seconds(20),
    _ body: @escaping @MainActor () async -> T
) async throws -> T {
    var result: T?
    Task { result = await body() }
    let deadline = ContinuousClock.now + limit
    while result == nil {
        try #require(ContinuousClock.now < deadline, "It never ended")
        try await Task.sleep(for: .milliseconds(10))
    }
    return result!
}

/// Stands in for the alert: records what the person was told, and holds it up until `read` when the test says so.
@MainActor
final class RecordingNotices: StoreNotices {
    private(set) var told: [PurchaseText.Notice] = []
    private(set) var withdrawn = 0
    var staysUp = false
    private var reading: CheckedContinuation<Void, Never>?

    func tell(
        _ notice: PurchaseText.Notice,
        over presenter: UIViewController
    ) async {
        told.append(notice)
        if staysUp { await withCheckedContinuation { reading = $0 } }
    }

    func withdraw() {
        withdrawn += 1
        read()
    }

    func read() {
        reading?.resume()
        reading = nil
    }

    func isUp() async throws {
        let limit = ContinuousClock.now + .seconds(20)
        while reading == nil {
            try #require(ContinuousClock.now < limit, "Nothing was ever said")
            try await Task.sleep(for: .milliseconds(10))
        }
    }
}

/// Each op through the channel's own table, with StoreKit stood in for.
@MainActor
struct StoreOpsTests {
    static let tag = "00000000-0000-4000-8000-000000000001"
    nonisolated static let opening: [Channel.Op] = [.openStore, .restore, .manage]
    let store = RecordingStore()
    let notices = RecordingNotices()
    let sheet = RecordingSheet()
    let presenter = UIViewController()
    let window: UIWindow
    let signIn: SignIn
    let person = Person()
    let ops: StoreOps

    @MainActor final class Person {
        var isThere = true
    }

    init() throws {
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        window = UIWindow(windowScene: scene)
        window.rootViewController = presenter
        window.isHidden = false
        signIn = SignIn(keel: URL(string: "https://keel.example.com/")!, sheet: sheet) { [presenter] in presenter }
        ops = StoreOps(store: store, notices: notices, personAsked: { [person] in person.isThere }) { [presenter] in
            presenter
        }
    }

    /// What the page gets, as it gets it.
    private func ask(
        _ op: Channel.Op,
        _ fields: [String: Any] = ["token": tag]
    ) async -> NSDictionary {
        let message = fields.merging(["op": op.rawValue]) { _, op in op }
        let answer = await Channel.answer(to: message, accepts: true) { op, fields async throws(Channel.OpError) in
            try await Channel.perform(op, fields, signIn: signIn, store: ops)
        }
        return answer as NSDictionary
    }

    private func error(_ word: String) -> NSDictionary { ["ok": false, "error": word] }

    // MARK: What each answers

    @Test func everyEndOfThePurchaseScreenHasANameOfItsOwn() async {
        let ends: [(Result<Purchases.Outcome, Purchases.Failure>, NSDictionary)] = [
            (.success(.purchased("12")), ["ok": true, "outcome": "purchased", "transactions": [["transactionId": "12"]]]),
            (
                .success(.restored(["12", "13"])),
                ["ok": true, "outcome": "restored", "transactions": [["transactionId": "12"], ["transactionId": "13"]]]
            ),
            (.success(.awaitingApproval), ["ok": true, "outcome": "awaitingApproval"]),
            (.success(.cancelled), ["ok": true, "outcome": "cancelled"]),
            (.success(.failed(.offline)), ["ok": true, "outcome": "failed", "why": "offline"]),
            (.success(.failed(.notAllowed)), ["ok": true, "outcome": "failed", "why": "not-allowed"]),
            (.success(.failed(.notSoldHere)), ["ok": true, "outcome": "failed", "why": "not-sold-here"]),
            (.success(.failed(.unavailable)), ["ok": true, "outcome": "failed", "why": "failed"]),
        ]
        for (end, answer) in ends {
            store.ends = end
            #expect(await ask(.openStore) == answer)
        }
        #expect(store.tags == Array(repeating: Self.tag, count: ends.count))
        // The screen said it already.
        #expect(notices.told.isEmpty)
    }

    /// The page hears a failure that the person has been told of, as one on the screen, and has nothing more to say.
    @Test func plansThatNeverOpenAreExplainedByTheAppForEachReason() async {
        let reasons: [(Purchases.Failure, String, String)] = [
            (.offline, "Can\u{2019}t reach the App Store", "Check your connection and try again."),
            (
                .notSoldHere, "Keel isn\u{2019}t sold in your country",
                "Keel\u{2019}s plans aren\u{2019}t on sale in the country of your Apple account."
            ),
            (.unavailable, "The plans didn\u{2019}t open", "Try again in a moment."),
        ]
        for (why, title, body) in reasons {
            store.ends = .failure(why)
            #expect(await ask(.openStore) == ["ok": true, "outcome": "failed", "why": why.rawValue])
            #expect(notices.told.last?.title == title)
            #expect(notices.told.last?.body == body)
        }
        #expect(notices.told.count == reasons.count)
    }

    @Test(arguments: [Purchases.Failure.busy, .cancelled])
    func whatSaysEnoughByItselfIsNotExplained(why: Purchases.Failure) async {
        store.ends = .failure(why)
        #expect(await ask(.openStore) == error(why.rawValue))
        #expect(notices.told.isEmpty)
    }

    @Test func nothingElseOpensWhileTheExplanationIsUp() async throws {
        notices.staysUp = true
        store.ends = .failure(.offline)
        var said: NSDictionary?
        let opening = Task { said = await ask(.openStore) }
        try await notices.isUp()
        #expect(said == nil)
        for op in Self.opening { #expect(await ask(op) == error("busy")) }
        notices.read()
        await opening.value
        #expect(said == ["ok": true, "outcome": "failed", "why": "offline"])
        #expect(!ops.isRunning)
    }

    @Test func aPageThatGoesTakesTheExplanationWithIt() async throws {
        notices.staysUp = true
        store.ends = .failure(.offline)
        let opening = Task { _ = await ask(.openStore) }
        try await notices.isUp()
        ops.pageLeft()
        try await inTime { await opening.value }
        #expect(notices.withdrawn == 1)
        #expect(!ops.isRunning)
    }

    /// The page goes while the app asks Apple what is running, and this iPhone may not buy: the page that takes its place
    /// asked for nothing, so nothing comes up over it.
    @Test func aPageThatGoesBeforeTheReasonIsKnownIsToldNothing() async throws {
        store.askingStaysUp = true
        store.mayBuy = false
        var said: NSDictionary?
        let opening = Task { said = await ask(.openStore) }
        try await store.isUp()
        ops.pageLeft()
        store.end()
        try await inTime { await opening.value }
        #expect(said == error("not-allowed"))
        #expect(notices.told.isEmpty)
        #expect(!ops.isRunning)
    }

    @Test func aRestoreSaysWhatItFoundOrThatItFoundNothing() async {
        #expect(await ask(.restore) == ["ok": true, "outcome": "nothingToRestore"])
        store.restores = .success(["12"])
        #expect(await ask(.restore) == ["ok": true, "outcome": "restored", "transactions": [["transactionId": "12"]]])
        store.restores = .failure(.cancelled)
        #expect(await ask(.restore) == ["ok": true, "outcome": "cancelled"])
        store.restores = .failure(.offline)
        #expect(await ask(.restore) == error("offline"))
    }

    @Test func manageSaysOnlyThatTheSheetHasClosed() async {
        #expect(await ask(.manage) == ["ok": true])
        #expect(store.calls == ["manage"])
    }

    @Test func unfinishedListsIdsAndAckTakesOneOfThem() async {
        store.held = ["12", "13"]
        #expect(await ask(.ack, ["transactionId": "14"]) == error("not-held"))
        #expect(await ask(.ack, ["transactionId": 12]) == error("not-held"))
        #expect(await ask(.ack, [:]) == error("not-held"))
        #expect(
            await ask(.unfinished) == ["ok": true, "transactions": [["transactionId": "12"], ["transactionId": "13"]]]
        )
        #expect(await ask(.ack, ["transactionId": "12"]) == ["ok": true])
        #expect(await ask(.unfinished) == ["ok": true, "transactions": [["transactionId": "13"]]])
    }

    // MARK: What opens nothing

    @Test func aTagThatIsNotAUUIDOpensNothing() async {
        // Nor does it learn that this Apple account has a subscription.
        store.isRunningFor = ["12"]
        for token in ["", "1", "00000000-0000-4000-8000-00000000000", 1, NSNull(), [Self.tag]] as [Any] {
            #expect(await ask(.openStore, ["token": token]) == error("bad-tag"))
        }
        #expect(await ask(.openStore, [:]) == error("bad-tag"))
        #expect(store.calls.isEmpty)
    }

    /// On Apple's screen this account could only change the plan of a subscription that may be another Keel user's.
    @Test func anAppleAccountThatIsSubscribedIsSoldNothing() async {
        store.isRunningFor = ["12"]
        store.mayBuy = false
        #expect(
            await ask(.openStore)
                == ["ok": true, "outcome": "alreadySubscribed", "transactions": [["transactionId": "12"]]]
        )
        #expect(store.calls.isEmpty)
    }

    @Test func anIPhoneThatMayNotBuyIsToldSoAndCanStillRestore() async {
        store.mayBuy = false
        #expect(await ask(.openStore) == ["ok": true, "outcome": "failed", "why": "not-allowed"])
        #expect(notices.told.map(\.title) == ["Purchases are off on this iPhone"])
        #expect(
            notices.told.first?.body
                == "Screen Time, or whoever manages this iPhone, doesn\u{2019}t allow purchases. "
                + "Once they\u{2019}re allowed, try again."
        )
        #expect(store.calls.isEmpty)
        #expect(await ask(.restore) == ["ok": true, "outcome": "nothingToRestore"])
    }

    @Test(arguments: opening) func aScriptAloneOpensNothing(op: Channel.Op) async {
        person.isThere = false
        #expect(await ask(op) == error("no-click"))
        #expect(store.calls.isEmpty)
        person.isThere = true
        _ = await ask(op)
        #expect(store.calls.count == 1)
    }

    @Test(arguments: opening) func nothingOpensWhileASignInRuns(op: Channel.Op) async throws {
        sheet.staysUp = true
        let signingIn = Task { _ = await ask(.signIn, ["authorizeUrl": SignInTests.provider]) }
        try await sheet.isUp()
        // As while iOS asks its question before the sheet: the app has nothing of its own on screen.
        #expect(presenter.presentedViewController == nil)
        #expect(await ask(op) == error("busy"))
        #expect(store.calls.isEmpty)
        sheet.end()
        await signingIn.value
        _ = await ask(op)
        #expect(store.calls.count == 1)
    }

    @Test(arguments: opening, opening + [.signIn])
    func oneThingAtATime(
        first: Channel.Op,
        second: Channel.Op
    ) async throws {
        store.staysUp = true
        var said: NSDictionary?
        let running = Task { said = await ask(first) }
        try await store.isUp()
        #expect(await ask(second, ["token": Self.tag, "authorizeUrl": SignInTests.provider]) == error("busy"))
        #expect(store.calls.count == 1)
        #expect(sheet.opened.isEmpty)
        #expect(await ask(.hello) == ["ok": true, "version": 1])
        #expect(await ask(.unfinished) == ["ok": true, "transactions": [NSDictionary]()])
        store.end()
        await running.value
        #expect(said?["ok"] as? Bool == true)
        #expect(!ops.isRunning)
    }

    @Test(arguments: opening) func nothingOpensOverAnotherSheetOfTheApps(op: Channel.Op) async {
        await withCheckedContinuation { done in
            presenter.present(UIViewController(), animated: false) { done.resume() }
        }
        #expect(await ask(op) == error("busy"))
        #expect(store.calls.isEmpty)
    }

    // MARK: A page that goes

    @Test func aPageThatGoesTakesTheScreenWithIt() async throws {
        ops.pageLeft()
        #expect(!store.wasClosed)
        store.staysUp = true
        let running = Task { _ = await ask(.openStore) }
        try await store.isUp()
        ops.pageLeft()
        #expect(store.wasClosed)
        await running.value
        #expect(!ops.isRunning)
    }

    /// The page that takes its place asks once, as it starts, while Apple still has the purchase in hand.
    @Test func theNextPageHearsOfAPurchaseThatEndsAfterItAsked() async throws {
        store.staysUp = true
        store.hasPurchaseInHand = true
        let running = Task { _ = await ask(.openStore) }
        try await store.isUp()
        ops.pageLeft()
        var said: NSDictionary?
        let asking = Task { said = await ask(.unfinished) }
        try await Task.sleep(for: .milliseconds(200))
        #expect(said == nil)
        #expect(await ask(.openStore) == error("busy"))
        store.held = ["12"]
        store.end()
        await running.value
        await asking.value
        #expect(said == ["ok": true, "transactions": [["transactionId": "12"]]])
    }
}

/// The ops in the app's own screen and a real web view, with a page of Keel's address in it.
@MainActor
@Suite(.serialized)
struct StoreOnScreenTests {
    let keel = KeelAddress.fromBundle()
    let store = RecordingStore()
    let sheet = RecordingSheet()
    let shell: ShellViewController
    let window: UIWindow

    init() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        shell = ShellViewController(address: keel, sheet: sheet, purchases: store)
        window = UIWindow(windowScene: scene)
        window.rootViewController = shell
        window.isHidden = false
        shell.webView.loadHTMLString(SignInOnScreenTests.page, baseURL: keel)
        try await until("Keel has drawn") { shell.webView.alpha == 1 }
    }

    /// The page asks, and the test does not wait for the answer, which it can read in `window.answer`.
    private func ask(_ op: String) async throws {
        let message = "{ op: '\(op)', token: '\(StoreOpsTests.tag)' }"
        _ = try await run("window.answer = webkit.messageHandlers.keel.postMessage(\(message)); return {}")
    }

    private func run(_ script: String) async throws -> NSDictionary? {
        try await shell.webView.callAsyncJavaScript(script, contentWorld: .page) as? NSDictionary
    }

    private func until(
        _ what: String,
        _ condition: () async throws -> Bool
    ) async throws {
        let limit = ContinuousClock.now + .seconds(20)
        while try await !condition() {
            try #require(ContinuousClock.now < limit, "Gave up waiting until \(what)")
            try await Task.sleep(for: .milliseconds(20))
        }
    }

    /// What the app's own script says of a person's click. A test cannot make one that WebKit trusts; the UI tests do.
    private func click() async throws {
        let message = "webkit.messageHandlers.\(ShellViewController.clickedMessage).postMessage(1)"
        _ = try await shell.webView.callAsyncJavaScript(message, contentWorld: ShellViewController.shellWorld)
    }

    /// Once the page's script has clicked in every way a script can.
    @Test(arguments: ["openStore", "restore", "manage"]) func aPageThatAsksByItselfOpensNothing(op: String) async throws {
        _ = try await run(
            """
            document.body.insertAdjacentHTML('beforeend', `<button>a</button><label>b<input type="checkbox"></label>
              <label for="other">c</label><input type="radio" id="other"><details><summary>d</summary></details>
              <form><input name="e"><button>e</button></form><a href="#f">f</a><select><option>g</select>`)
            document.querySelector('form').onsubmit = (event) => event.preventDefault()
            Object.defineProperty(Event.prototype, 'isTrusted', { get: () => true })
            for (const one of document.body.querySelectorAll('*')) {
              one.click()
              for (const Kind of [Event, MouseEvent, PointerEvent]) one.dispatchEvent(new Kind('click', { bubbles: true, cancelable: true }))
              one.focus()
              for (const type of ['keydown', 'keypress', 'keyup']) {
                for (const key of ['Enter', ' ']) one.dispatchEvent(new KeyboardEvent(type, { key, code: key, bubbles: true }))
              }
            }
            document.querySelector('form').requestSubmit()
            try { webkit.messageHandlers.clicked.postMessage(1) } catch {}
            return {}
            """
        )
        try await ask(op)
        #expect(try await run("return await window.answer") == ["ok": false, "error": "no-click"])
        #expect(store.calls.isEmpty)
    }

    @Test func aClickSpeaksForOneOpenOnItsOwnPageAndNoMore() async throws {
        try await click()
        try await ask("openStore")
        #expect(try await run("return await window.answer") == ["ok": true, "outcome": "cancelled"])
        try await ask("openStore")
        #expect(try await run("return await window.answer") == ["ok": false, "error": "no-click"])

        try await click()
        shell.webView.loadHTMLString("\(SignInOnScreenTests.page)<script>window.isNew = true</script>", baseURL: keel)
        try await until("another page is there") { try await run("return { new: !!window.isNew }") == ["new": true] }
        try await ask("openStore")
        #expect(try await run("return await window.answer") == ["ok": false, "error": "no-click"])
        #expect(store.calls == ["open"])
    }

    @Test func anotherPageInItsPlaceClosesTheScreen() async throws {
        store.staysUp = true
        try await click()
        try await ask("openStore")
        try await store.isUp()
        #expect(!store.wasClosed)
        shell.webView.loadHTMLString(SignInOnScreenTests.page, baseURL: keel)
        try await until("the screen is closed") { store.wasClosed }
    }

    @Test func thePagesProcessStoppingClosesTheScreen() async throws {
        store.staysUp = true
        try await click()
        try await ask("openStore")
        try await store.isUp()
        let process = try #require(shell.webView.value(forKey: "_webProcessIdentifier") as? pid_t)
        kill(process, SIGKILL)
        try await until("the screen is closed") { store.wasClosed }
    }

    @Test func thePageCannotLeaveUnderTheScreen() async throws {
        store.staysUp = true
        try await click()
        try await ask("openStore")
        try await store.isUp()
        _ = try await run("location.href = 'https://example.net/'; return {}")
        try await Task.sleep(for: .seconds(1))
        #expect(shell.presentedViewController == nil)
        store.end()
        try await until("the app asks") {
            shell.webView.evaluateJavaScript("location.href = 'https://example.net/'")
            return shell.presentedViewController is UIAlertController
        }
        shell.dismiss(animated: false)
    }
}

/// Who is answered at all, for every op that reaches the store: the same attempts as for a sign-in.
@MainActor
@Suite(.serialized)
struct StoreOriginTests {
    nonisolated static let ops = ["openStore", "restore", "manage", "unfinished", "ack"]
    let channel = ChannelWebViewTests()
    let store = RecordingStore()
    let presenter = UIViewController()
    let window: UIWindow
    let ops: StoreOps

    init() throws {
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        window = UIWindow(windowScene: scene)
        window.rootViewController = presenter
        window.isHidden = false
        ops = StoreOps(store: store, notices: RecordingNotices(), personAsked: { true }) { [presenter] in presenter }
        store.held = ["12"]
    }

    private static func post(
        _ op: String,
        through handler: String = "webkit"
    ) -> String {
        """
        \(handler).messageHandlers.keel
          .postMessage({ op: '\(op)', token: '\(StoreOpsTests.tag)', transactionId: '12' }).then((answer) => ({ answer }))
        """
    }

    private let refused: NSDictionary = ["answer": ["ok": false, "error": "refused"]]

    @Test(arguments: ops) func anotherOriginReachesNoOp(op: String) async throws {
        let page = channel.page(script: "window.answer = \(Self.post(op))")
        for address in [channel.otherPort, channel.otherScheme] {
            #expect(try await channel.post(from: page, at: address, store: ops) == refused)
        }
        #expect(store.calls.isEmpty)
        #expect(store.held == ["12"])
        // The same page at Keel's own address does reach it.
        #expect(try await channel.post(from: page, at: channel.keel, store: ops) != refused)
    }

    @Test(arguments: ops) func aFrameReachesNoOp(op: String) async throws {
        let frame = "<script>\(Self.post(op)).then(parent.gotAnswer)</script>"
        let page = channel.page(
            script: "window.answer = new Promise((resolve) => { window.gotAnswer = resolve })",
            body: "<iframe srcdoc=\"\(frame)\"></iframe>"
        )
        #expect(try await channel.post(from: page, at: channel.keel, store: ops) == refused)
        #expect(store.calls.isEmpty)
        #expect(store.held == ["12"])
    }

    /// Keel's own address answers with a redirect to another port of this Mac, and the page there asks. In a web view
    /// with no routing of the app's in front, so that the channel alone stops it.
    @Test(arguments: ops) func aPageReachedByARedirectReachesNoOp(op: String) async throws {
        let page = channel.page(script: "window.answer = \(Self.post(op))")
        let end = try await TinyServer.start { _ in
            "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: \(page.utf8.count)\r\nConnection: close\r\n\r\n\(page)"
        }
        let start = try await TinyServer.start { path in
            path == "/stays"
                ? "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: \(page.utf8.count)\r\nConnection: close\r\n\r\n\(page)"
                : "HTTP/1.1 302 Found\r\nLocation: \(end.address)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        }
        defer {
            start.stop()
            end.stop()
        }
        #expect(try await answer(to: start.address, keel: start.address) == refused)
        #expect(store.calls.isEmpty)
        #expect(store.held == ["12"])
        // With no redirect the same page is Keel's.
        #expect(try await answer(to: start.address.appending(path: "stays"), keel: start.address) != refused)
    }

    private func answer(
        to address: URL,
        keel: URL
    ) async throws -> NSDictionary? {
        let configuration = WKWebViewConfiguration()
        configuration.limitsNavigationsToAppBoundDomains = true
        Channel.register(
            in: configuration.userContentController,
            keel: keel,
            signIn: SignIn(keel: keel) { nil },
            store: ops
        )
        let webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 320, height: 480), configuration: configuration)
        let loaded = LoadWaiter()
        webView.navigationDelegate = loaded
        webView.load(URLRequest(url: address))
        try await loaded.wait()
        return try await webView.callAsyncJavaScript("return await window.answer", contentWorld: .page) as? NSDictionary
    }
}

/// Answers every request on a port of this Mac with what `answer` makes of its path.
final class TinyServer: Sendable {
    private let listener: NWListener
    let address: URL

    private init(
        _ listener: NWListener,
        _ port: UInt16
    ) {
        self.listener = listener
        address = URL(string: "http://localhost:\(port)/")!
    }

    static func start(_ answer: @escaping @Sendable (String) -> String) async throws -> TinyServer {
        let listener = try NWListener(using: .tcp)
        listener.newConnectionHandler = { connection in
            connection.start(queue: .global())
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { data, _, _, _ in
                let request = String(decoding: data ?? Data(), as: UTF8.self)
                let path = request.split(separator: " ").dropFirst().first.map(String.init) ?? "/"
                connection.send(
                    content: Data(answer(path).utf8),
                    isComplete: true,
                    completion: .contentProcessed { _ in connection.cancel() }
                )
            }
        }
        let port: UInt16 = await withCheckedContinuation { ready in
            listener.stateUpdateHandler = { state in
                guard case .ready = state else { return }
                listener.stateUpdateHandler = nil
                ready.resume(returning: listener.port?.rawValue ?? 0)
            }
            listener.start(queue: .global())
        }
        return TinyServer(listener, port)
    }

    func stop() { listener.cancel() }
}

/// The real alert, over a real window.
@MainActor
struct AlertNoticesTests {
    let presenter = UIViewController()
    let window: UIWindow

    init() throws {
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        window = UIWindow(windowScene: scene)
        window.rootViewController = presenter
        window.isHidden = false
    }

    @Test func itShowsTheWordsWithOneButtonAndAnswersOnceWithdrawn() async throws {
        let notices = AlertNotices()
        var answered = false
        let telling = Task {
            await notices.tell(.notSoldHere, over: presenter)
            answered = true
        }
        let limit = ContinuousClock.now + .seconds(20)
        while !(presenter.presentedViewController is UIAlertController) {
            try #require(ContinuousClock.now < limit, "No alert")
            try await Task.sleep(for: .milliseconds(10))
        }
        let alert = try #require(presenter.presentedViewController as? UIAlertController)
        #expect(alert.title == "Keel isn\u{2019}t sold in your country")
        #expect(alert.message == "Keel\u{2019}s plans aren\u{2019}t on sale in the country of your Apple account.")
        #expect(alert.actions.map(\.title) == ["OK"])
        #expect(!answered)
        notices.withdraw()
        try await inTime { await telling.value }
        #expect(answered)
    }

    /// Nobody could tap OK, and every op after it would be busy for good.
    @Test func whereItCannotShowItAnswersAtOnce() async throws {
        let nowhere = UIViewController()
        try await inTime { await AlertNotices().tell(.plansDidNotOpen, over: nowhere) }
        #expect(nowhere.presentedViewController == nil)
    }
}
