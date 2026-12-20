import WebKit

/// The one channel between Keel's page and the app: a handler named `keel` in the page's world, with a reply, so a
/// `postMessage({ op, … })` gets a promise back. Every answer is `{ ok: true, … }` or `{ ok: false, error }`.
///
/// The handler lives in the page's world, where every frame and any page the web view shows can post to it, since
/// WebKit cannot add a handler to one frame only. So nothing reaches an op unless `Routing.acceptsMessage` accepts the
/// message: Keel's own scheme, host and port, in the main frame. The origin is the boundary. WebKit reports the frame
/// whose `window.webkit` was used, so a frame of Keel's own origin that posts through `parent.webkit` counts as the
/// main frame; it could run script in the page anyway. An op that script on Keel's origin must not drive needs a guard
/// of its own, such as a recent touch or a system sheet the person confirms.
@MainActor
enum Channel {
    static let name = "keel"
    /// What `hello` answers. The page knows it is inside the app when the handler exists and `hello` answers this.
    static let version = 1

    enum Op: String {
        case hello
        case signIn
        case openStore
        case restore
        case manage
        case unfinished
        case ack

        /// Whether it puts something of the system's on screen. There is one at a time, whoever's it is.
        var opensSomething: Bool {
            switch self {
            case .signIn, .openStore, .restore, .manage: true
            case .hello, .unfinished, .ack: false
            }
        }
    }

    enum Failure: String {
        /// Another origin, or a frame that posts through its own `window.webkit`. It learns nothing else, not even
        /// whether the op exists.
        case refused
        case unknownOp = "unknown-op"
        case busy
    }

    /// An op that could not be done: the page gets `error` as it stands.
    struct OpError: Error {
        let error: String
    }

    /// The native side of the ops: what each is given is the message's own fields, and what it returns goes beside
    /// `ok: true`.
    typealias Perform = (Op, _ fields: [String: Any]) async throws(OpError) -> [String: Any]

    static func register(
        in controller: WKUserContentController,
        keel: URL,
        signIn: SignIn,
        store: StoreOps
    ) {
        let handler = Handler(keel: keel) { op, fields async throws(OpError) in
            try await perform(op, fields, signIn: signIn, store: store)
        }
        controller.addScriptMessageHandler(handler, contentWorld: .page, name: name)
    }

    /// The answer to one message. The body is read only once the origin is accepted. `perform` is the native side of
    /// each op and runs only for an accepted message with an op the channel knows.
    static func answer(
        to body: @autoclosure () -> Any,
        accepts: Bool,
        perform: Perform
    ) async -> [String: Any] {
        guard accepts else { return failure(Failure.refused.rawValue) }
        guard let fields = body() as? [String: Any], let name = fields["op"] as? String, let op = Op(rawValue: name)
        else { return failure(Failure.unknownOp.rawValue) }
        do {
            return ["ok": true].merging(try await perform(op, fields)) { kept, _ in kept }
        } catch {
            return failure(error.error)
        }
    }

    static func perform(
        _ op: Op,
        _ fields: [String: Any],
        signIn: SignIn,
        store: StoreOps
    ) async throws(OpError) -> [String: Any] {
        // Neither can be seen on screen all the while it runs: iOS asks its question before the sign-in sheet, and the
        // purchase screen waits for Apple's plans.
        if op.opensSomething, signIn.isRunning || store.isRunning { throw OpError(error: Failure.busy.rawValue) }
        switch op {
        case .hello:
            return ["version": version]
        case .signIn:
            return try await signIn.answer(fields)
        case .openStore:
            return try await store.open(fields)
        case .restore:
            return try await store.restore()
        case .manage:
            return try await store.manage()
        case .unfinished:
            return await store.unfinished()
        case .ack:
            return try await store.acknowledge(fields)
        }
    }

    private static func failure(_ error: String) -> [String: Any] {
        ["ok": false, "error": error]
    }

    /// The content controller keeps its handlers alive, so what this holds must not hold the web view.
    private final class Handler: NSObject, WKScriptMessageHandlerWithReply {
        let keel: URL
        let perform: Perform

        init(
            keel: URL,
            perform: @escaping Perform
        ) {
            self.keel = keel
            self.perform = perform
        }

        func userContentController(
            _ userContentController: WKUserContentController,
            didReceive message: WKScriptMessage
        ) async -> (Any?, String?) {
            let origin = message.frameInfo.securityOrigin
            let accepts = Routing.acceptsMessage(
                isMainFrame: message.frameInfo.isMainFrame,
                scheme: origin.protocol,
                host: origin.host,
                port: origin.port,
                keel: keel
            )
            // Always a value, never the error string: WebKit turns that into a rejected promise, and the page reads
            // every answer, refusals included, the same way.
            return (await answer(to: message.body, accepts: accepts, perform: perform), nil)
        }
    }
}
