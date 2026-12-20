import Foundation
import Testing
import WebKit

@testable import Keel

/// The answers the `keel` channel gives, without a web view.
@MainActor
struct ChannelAnswerTests {
    /// Every op that reached native code, so a test can say none did.
    @MainActor
    final class Recorder {
        var ops: [Channel.Op] = []
        func perform(
            _ op: Channel.Op,
            _ fields: [String: Any]
        ) async throws(Channel.OpError) -> [String: Any] {
            ops.append(op)
            return try await Channel.perform(
                op,
                fields,
                signIn: SignIn(keel: KeelAddress.fromBundle()) { nil },
                store: StoreOps(store: RecordingStore(), personAsked: { false }, presenter: { nil })
            )
        }
    }

    func answer(
        _ body: Any,
        accepts: Bool,
        recorder: Recorder
    ) async -> [String: Any] {
        await Channel.answer(to: body, accepts: accepts, perform: recorder.perform)
    }

    @Test func helloAnswersTheVersion() async {
        let recorder = Recorder()
        let reply = await answer(["op": "hello"], accepts: true, recorder: recorder)
        #expect(reply["ok"] as? Bool == true)
        #expect(reply["version"] as? Int == Channel.version)
        #expect(Channel.version == 1)
        #expect(recorder.ops == [.hello])
    }

    @Test func aMessageTheOriginRuleRefusesReachesNoNativeCode() async {
        let recorder = Recorder()
        let reply = await answer(["op": "hello"], accepts: false, recorder: recorder)
        #expect(reply["ok"] as? Bool == false)
        #expect(reply["error"] as? String == Channel.Failure.refused.rawValue)
        #expect(reply["version"] == nil)
        #expect(recorder.ops.isEmpty)
    }

    @Test func anUnknownOpOrNoOpReachesNoNativeCode() async {
        let recorder = Recorder()
        let bodies: [Any] = [
            ["op": "SignIn"],
            ["op": "HELLO"],
            ["op": " hello"],
            ["op": 1],
            ["kind": "hello"],
            [String: Any](),
            "hello",
            1,
            NSNull(),
        ]
        for body in bodies {
            let reply = await answer(body, accepts: true, recorder: recorder)
            #expect(reply["ok"] as? Bool == false)
            #expect(reply["error"] as? String == Channel.Failure.unknownOp.rawValue)
        }
        #expect(recorder.ops.isEmpty)
    }

    @Test func aRefusedMessagesBodyIsNeverRead() async {
        var read = false
        func body() -> Any {
            read = true
            return ["op": "hello"]
        }
        let reply = await Channel.answer(to: body(), accepts: false, perform: Recorder().perform)
        #expect(reply["error"] as? String == Channel.Failure.refused.rawValue)
        #expect(!read)
        _ = await Channel.answer(to: body(), accepts: true, perform: Recorder().perform)
        #expect(read)
    }

    @Test func anOriginRefusalWinsOverAnUnknownOp() async {
        // Another origin learns nothing about which ops exist.
        let recorder = Recorder()
        let reply = await answer(["op": "nothing"], accepts: false, recorder: recorder)
        #expect(reply["error"] as? String == Channel.Failure.refused.rawValue)
    }
}

/// The channel in a real web view: a page loaded from a string at an address, posting to `keel` and reading the answer.
/// Messages reach a handler only on the app's own domains (`WKAppBoundDomains`), so the pages use the build's host.
@MainActor
@Suite(.serialized)
struct ChannelWebViewTests {
    /// The build's own address, from Info.plist, as the app uses it.
    let keel = KeelAddress.fromBundle()

    /// The same host on another port: a different origin that WebKit still treats as an app-bound domain, so the
    /// message does reach the handler and only the origin rule stops it.
    var otherPort: URL {
        var parts = URLComponents(url: keel, resolvingAgainstBaseURL: false)!
        parts.port = (keel.port ?? 80) + 1
        return parts.url!
    }

    var otherScheme: URL {
        var parts = URLComponents(url: keel, resolvingAgainstBaseURL: false)!
        parts.scheme = keel.scheme == "https" ? "http" : "https"
        return parts.url!
    }

    static let postHello = """
        window.answer = window.webkit.messageHandlers.keel.postMessage({ op: 'hello' })
          .then((value) => ({ resolved: value }), (error) => ({ rejected: String(error && error.message) }))
        """

    @Test func keelsOwnPageGetsTheVersion() async throws {
        let result = try await post(from: page(script: Self.postHello), at: keel)
        #expect(result == ["resolved": ["ok": true, "version": 1]] as NSDictionary)
    }

    @Test func anUnknownOpFromKeelsOwnPageIsAnError() async throws {
        let script = """
            window.answer = window.webkit.messageHandlers.keel.postMessage({ op: 'signOut' })
              .then((value) => ({ resolved: value }), (error) => ({ rejected: String(error && error.message) }))
            """
        let result = try await post(from: page(script: script), at: keel)
        #expect(result == ["resolved": ["ok": false, "error": "unknown-op"]] as NSDictionary)
    }

    @Test func anotherPortIsRefused() async throws {
        let result = try await post(from: page(script: Self.postHello), at: otherPort)
        #expect(result == ["resolved": ["ok": false, "error": "refused"]] as NSDictionary)
    }

    @Test func anotherSchemeIsRefused() async throws {
        let result = try await post(from: page(script: Self.postHello), at: otherScheme)
        #expect(result == ["resolved": ["ok": false, "error": "refused"]] as NSDictionary)
    }

    /// A frame inside Keel's page with Keel's own origin (`srcdoc` inherits it), posting through its own
    /// `window.webkit`: WebKit reports it as a frame, and only the main-frame test stops it.
    @Test func aFramePostingThroughItsOwnHandlerIsRefused() async throws {
        let result = try await post(from: framePage(handler: "webkit"), at: keel)
        #expect(result == ["resolved": ["ok": false, "error": "refused"]] as NSDictionary)
    }

    /// The same frame posting through `parent.webkit` is answered: WebKit reports the frame that owns the handler
    /// object, the main frame. Not a defence anyone may rely on: Keel's origin is the boundary, and such a frame could
    /// run script in the page anyway. Recorded so a change in WebKit or in the rule shows up here.
    @Test func aFramePostingThroughItsParentsHandlerIsAnsweredAsTheMainFrame() async throws {
        let result = try await post(from: framePage(handler: "parent.webkit"), at: keel)
        #expect(result == ["resolved": ["ok": true, "version": 1]] as NSDictionary)
    }

    func framePage(handler: String) -> String {
        let frame = """
            <script>
            \(handler).messageHandlers.keel.postMessage({ op: 'hello' })
              .then((value) => parent.gotAnswer({ resolved: value }), (error) => parent.gotAnswer({ rejected: String(error && error.message) }))
            </script>
            """
        return page(
            script: "window.answer = new Promise((resolve) => { window.gotAnswer = resolve })",
            body: "<iframe srcdoc=\"\(frame.replacingOccurrences(of: "\"", with: "&quot;"))\"></iframe>"
        )
    }

    // MARK: Helpers

    func page(
        script: String,
        body: String = ""
    ) -> String {
        "<!doctype html><html><head><script>\(script)</script></head><body>\(body)</body></html>"
    }

    /// Loads `html` as if it came from `address` in a web view set up the way the app sets up its own, and returns
    /// what the page put in `window.answer`.
    func post(
        from html: String,
        at address: URL,
        signIn: SignIn? = nil,
        store: StoreOps? = nil
    ) async throws -> NSDictionary? {
        let configuration = WKWebViewConfiguration()
        configuration.limitsNavigationsToAppBoundDomains = true
        Channel.register(
            in: configuration.userContentController,
            keel: keel,
            signIn: signIn ?? SignIn(keel: keel) { nil },
            store: store ?? StoreOps(store: RecordingStore(), personAsked: { false }, presenter: { nil })
        )
        let webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 320, height: 480), configuration: configuration)
        let loaded = LoadWaiter()
        webView.navigationDelegate = loaded
        webView.loadHTMLString(html, baseURL: address)
        try await loaded.wait()
        let value = try await webView.callAsyncJavaScript(
            "return await window.answer",
            contentWorld: .page
        )
        return value as? NSDictionary
    }
}

@MainActor
final class LoadWaiter: NSObject, WKNavigationDelegate {
    private var continuation: CheckedContinuation<Void, Error>?
    private var finished: Result<Void, Error>?

    func wait() async throws {
        if let finished { return try finished.get() }
        try await withCheckedThrowingContinuation { continuation = $0 }
    }

    private func end(_ result: Result<Void, Error>) {
        guard finished == nil else { return }
        finished = result
        continuation?.resume(with: result)
        continuation = nil
    }

    func webView(
        _ webView: WKWebView,
        didFinish navigation: WKNavigation!
    ) {
        end(.success(()))
    }

    func webView(
        _ webView: WKWebView,
        didFail navigation: WKNavigation!,
        withError error: Error
    ) {
        end(.failure(error))
    }

    func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        end(.failure(error))
    }
}
