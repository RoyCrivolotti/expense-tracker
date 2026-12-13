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
enum Channel {
    static let name = "keel"
    /// What `hello` answers. The page knows it is inside the app when the handler exists and `hello` answers this.
    static let version = 1

    enum Op: String {
        case hello
    }

    enum Failure: String {
        /// Another origin, or a frame that posts through its own `window.webkit`. It learns nothing else, not even
        /// whether the op exists.
        case refused
        case unknownOp = "unknown-op"
    }

    static func register(
        in controller: WKUserContentController,
        keel: URL
    ) {
        controller.addScriptMessageHandler(Handler(keel: keel), contentWorld: .page, name: name)
    }

    /// The answer to one message. The body is read only once the origin is accepted. `perform` is the native side of
    /// each op and runs only for an accepted message with an op the channel knows.
    static func answer(
        to body: @autoclosure () -> Any,
        accepts: Bool,
        perform: (Op) -> [String: Any] = perform
    ) -> [String: Any] {
        guard accepts else { return failure(.refused) }
        guard let name = (body() as? [String: Any])?["op"] as? String, let op = Op(rawValue: name) else {
            return failure(.unknownOp)
        }
        return ["ok": true].merging(perform(op)) { kept, _ in kept }
    }

    static func perform(_ op: Op) -> [String: Any] {
        switch op {
        case .hello:
            return ["version": version]
        }
    }

    private static func failure(_ failure: Failure) -> [String: Any] {
        ["ok": false, "error": failure.rawValue]
    }

    /// The content controller keeps its handlers alive, so this holds nothing but the address it answers.
    private final class Handler: NSObject, WKScriptMessageHandlerWithReply {
        let keel: URL

        init(keel: URL) {
            self.keel = keel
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
            return (answer(to: message.body, accepts: accepts), nil)
        }
    }
}
