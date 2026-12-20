import UIKit
import UIKit.UIGestureRecognizerSubclass
import WebKit

/// One web view over the whole screen showing Keel. Keel draws under the status bar and the home indicator itself
/// (`viewport-fit=cover` and `env(safe-area-inset-*)`), so the web view is not inset.
final class ShellViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private let address: URL
    private(set) var webView: WKWebView!
    private lazy var downloads = Downloads(presenter: self)
    private let opening = OpeningView()
    private let unreachable = UnreachableView()
    private let touches = TouchRecorder()
    /// When a person last clicked something on the page, by `reportClicks`.
    private var lastClick: Date?
    private let sheet: (any SignInSeam)?
    private lazy var signIn = SignIn(keel: address, sheet: sheet) { [weak self] in self }
    private let purchases: any StoreSeam
    private lazy var store = StoreOps(
        store: purchases,
        personAsked: { [weak self] in self?.personAsked() ?? false },
        presenter: { [weak self] in self }
    )
    /// Whether Keel has drawn since the app started, from the network or from its saved copy.
    private var draw = FirstDraw()
    private var hasDrawn: Bool { draw.hasDrawn }
    /// When the person last answered Stay to "Leave Keel?" (`Leaving.quietAfterStay`).
    private var stayedAt: Date?
    /// Shows the "can't be reached" screen if Keel has not drawn within `LoadFailure.firstDrawLimit`.
    private var firstDrawTimer: Timer?
    /// When Try again was last tapped, so its spinner shows long enough to be seen even when the failure is instant.
    private var retriedAt: Date?
    /// A new window of Keel's own that the web view is loading in place; its answer decides whether it is a file.
    private var newWindow = NewWindowLoad()
    /// Where the page was sent at launch, held on the screen until the person chooses to go (`Leaving.hold`).
    private var heldLeave: (route: Route, url: URL)?

    /// The drawing check runs in a world of its own: the page's scripts and its frames cannot see its handler at all.
    static let shellWorld = WKContentWorld.world(name: "keel-shell")

    /// `sheet` is nil for the system's own, and `purchases` for StoreKit.
    init(
        address: URL,
        sheet: (any SignInSeam)? = nil,
        purchases: (any StoreSeam)? = nil
    ) {
        self.address = address
        self.sheet = sheet
        self.purchases = purchases ?? Purchases.shared
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("Not used from a storyboard") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(named: "Background")
        Downloads.clearLeftovers()

        let configuration = WKWebViewConfiguration()
        // Keel's service worker, and with it the saved copy and the offline start, only runs in a web view limited to
        // the app's own domains (WKAppBoundDomains in Info.plist). It also keeps every other site out of the web view.
        configuration.limitsNavigationsToAppBoundDomains = true
        configuration.websiteDataStore = .default()
        configuration.userContentController.addUserScript(
            WKUserScript(
                source: Self.reportFirstDrawing,
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true,
                in: Self.shellWorld
            )
        )
        configuration.userContentController.add(
            WeakMessageHandler(self),
            contentWorld: Self.shellWorld,
            name: Self.drawnMessage
        )
        configuration.userContentController.addUserScript(
            WKUserScript(
                source: Self.reportClicks,
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true,
                in: Self.shellWorld
            )
        )
        configuration.userContentController.add(
            WeakMessageHandler(self),
            contentWorld: Self.shellWorld,
            name: Self.clickedMessage
        )
        // Printing has to be reachable from the page's own script, so it lives in the page's world.
        configuration.userContentController.addUserScript(
            WKUserScript(source: Printing.pageScript, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page)
        )
        configuration.userContentController.add(WeakMessageHandler(self), contentWorld: .page, name: Printing.message)
        Channel.register(in: configuration.userContentController, keel: address, signIn: signIn, store: store)

        // No addresses, phone numbers or dates turned into links the system acts on.
        configuration.dataDetectorTypes = []

        webView = KeelWebView(frame: view.bounds, configuration: configuration)
        // A long press shows no system menu or preview: those act on a link (Email, Message, Call, Open Link) without
        // the app's routing. Dragging a link or text out is off too (Keel uses no drag and drop).
        webView.allowsLinkPreview = false
        KeelWebView.disableDragging(in: webView)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.addGestureRecognizer(touches)
        // The page paints its background a frame or two before it draws its opening, which would blink the mark away.
        // So the web view stays invisible, with `OpeningView` showing, until the page has drawn.
        webView.alpha = 0
        // Keel pays for the status bar and home indicator itself. Left to UIKit, the web view also leaves room for them
        // until the page's `viewport-fit=cover` is read. The page measures where its opening goes in that moment, so on a
        // phone with a home button the mark would jump 10 points up from the launch screen's.
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        #if DEBUG
            webView.isInspectable = true
        #endif

        opening.frame = view.bounds
        opening.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        unreachable.frame = view.bounds
        unreachable.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        unreachable.isHidden = true
        unreachable.retryButton.addAction(UIAction { [weak self] _ in self?.retry() }, for: .primaryActionTriggered)
        unreachable.openButton.addAction(
            UIAction { [weak self] _ in
                guard let self, let held = self.heldLeave else { return }
                self.leave(held.route, to: held.url)
            },
            for: .primaryActionTriggered
        )

        view.addSubview(opening)
        view.addSubview(webView)
        view.addSubview(unreachable)
        load()
    }

    private static let drawnMessage = "drawn"
    static let clickedMessage = "clicked"

    /// Tells the app of each click a person made, by touch, keyboard or VoiceOver. A click the page's own script makes is
    /// not trusted, and no script of the page's can say otherwise in this world. The app cannot ask WebKit whether a
    /// person is active instead: a script the app runs counts as one.
    private static let reportClicks = """
        window.addEventListener('click', (click) => {
          if (click.isTrusted) window.webkit.messageHandlers.\(clickedMessage).postMessage(1)
        }, true)
        """

    /// Tells the app once the page has put something in its root element and that has been on screen for a frame.
    private static let reportFirstDrawing = """
        (() => {
          const drawn = () => document.getElementById('root')?.firstElementChild
          const report = () =>
            requestAnimationFrame(() => requestAnimationFrame(() => window.webkit.messageHandlers.\(drawnMessage).postMessage(1)))
          if (drawn()) return report()
          // However long the page takes. A page that never draws is never reported, and the time limit ends on the
          // app's own screen.
          const watch = new MutationObserver(() => {
            if (!drawn()) return
            watch.disconnect()
            report()
          })
          watch.observe(document, { childList: true, subtree: true })
        })()
        """

    /// Every handler on this controller answers only Keel's own page in the main frame (`Routing.acceptsMessage`).
    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        let origin = message.frameInfo.securityOrigin
        let accepts = Routing.acceptsMessage(
            isMainFrame: message.frameInfo.isMainFrame,
            scheme: origin.protocol,
            host: origin.host,
            port: origin.port,
            keel: address
        )
        switch message.name {
        case Self.drawnMessage where accepts:
            reveal()
        case Self.clickedMessage where accepts:
            lastClick = Date()
        case Printing.message:
            if Printing.allowed(acceptsMessage: accepts, secondsSinceTouch: touches.secondsSinceLastTouch) {
                printPage()
            }
        default:
            break
        }
    }

    /// Whether a person's click on the page is behind what it asks for now. One click speaks once.
    private func personAsked() -> Bool {
        defer { lastClick = nil }
        return lastClick.map { Date().timeIntervalSince($0) <= StoreOps.clickWindow } ?? false
    }

    /// The system's print sheet for the page as it is, with the page's own print styles. It also saves a PDF.
    private func printPage() {
        guard presentedViewController == nil else { return }
        let info = UIPrintInfo.printInfo()
        info.jobName = "Keel"
        info.outputType = .general
        let printing = UIPrintInteractionController.shared
        printing.printInfo = info
        printing.printFormatter = webView.viewPrintFormatter()
        printing.present(animated: true)
    }

    private func reveal() {
        draw.drew()
        heldLeave = nil
        firstDrawTimer?.invalidate()
        webView.alpha = 1
        unreachable.isHidden = true
        unreachable.retryButton.configuration?.showsActivityIndicator = false
    }

    private func showUnreachable(_ kind: Unreachable = .noConnection) {
        firstDrawTimer?.invalidate()
        let shown = retriedAt.map { Date().timeIntervalSince($0) } ?? .infinity
        let wait = max(0, Self.retryFeedback - shown)
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in
            guard let self, !self.hasDrawn else { return }
            self.unreachable.retryButton.configuration?.showsActivityIndicator = false
            self.unreachable.show(kind)
            self.unreachable.isHidden = false
        }
    }

    /// The shortest time Try again shows its spinner.
    private static let retryFeedback: TimeInterval = 0.8

    /// On coming back to the app: try again if Keel has not drawn and nothing is loading. iOS also calls this at
    /// launch, while the first load runs, which it leaves alone. A launch sent elsewhere is held, not followed, so
    /// trying again never sends the person out of the app by itself.
    func retryIfUnreachable() {
        if !hasDrawn && (!unreachable.isHidden || !webView.isLoading) { load() }
        if hasDrawn { reloadIfBlank() }
    }

    /// Keel has drawn, but its page may have been emptied since (a script blanking it, a page of Keel's address with
    /// nothing in its root): coming back to the app loads Keel again, so reopening it is always a way back.
    private func reloadIfBlank() {
        webView.evaluateJavaScript(
            "!!document.getElementById('root')?.firstElementChild",
            in: nil,
            in: Self.shellWorld
        ) { [weak self] result in
            guard let self, case .success(let value) = result, (value as? Bool) == false else { return }
            self.draw = FirstDraw()
            self.webView.alpha = 0
            self.load()
        }
    }

    private func retry() {
        retriedAt = Date()
        unreachable.retryButton.configuration?.showsActivityIndicator = true
        load()
    }

    private func load(_ url: URL? = nil) {
        firstDrawTimer?.invalidate()
        firstDrawTimer = Timer.scheduledTimer(withTimeInterval: LoadFailure.firstDrawLimit, repeats: false) {
            [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.draw.timeLimitReached() else { return }
                self.showUnreachable()
            }
        }
        webView.stopLoading()
        webView.load(URLRequest(url: url ?? address))
    }

    // MARK: Where addresses go

    func webView(
        _ webView: WKWebView,
        decidePolicyFor action: WKNavigationAction,
        preferences: WKWebpagePreferences
    ) async -> (WKNavigationActionPolicy, WKWebpagePreferences) {
        // A request for a new window comes here first and, once allowed, to `createWebViewWith`, which routes it.
        guard let frame = action.targetFrame else { return (.allow, preferences) }
        let request = NavigationRequest(
            url: action.request.url,
            isMainFrame: frame.isMainFrame,
            isLinkTap: action.navigationType == .linkActivated,
            asksToDownload: action.shouldPerformDownload
        )
        let route = Routing.route(request, keel: address)
        let policy = follow(route, for: action.request.url)
        // Refused before Keel has drawn: nothing will draw, so say so rather than wait for the limit. A launch sent to
        // another site has its own screen (`leave`).
        // An address Keel cannot be (another app's, say) is the server's doing, not the network's.
        if policy == .cancel && frame.isMainFrame && !hasDrawn && route == .ignore { showUnreachable(.serverError) }
        return (policy, preferences)
    }

    /// A link with `target="_blank"` or a `window.open`. The app has no second window to give: the request goes where
    /// `Routing` sends it and the page is told there is no window.
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for action: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        let request = NavigationRequest(
            url: action.request.url,
            opensNewWindow: true,
            isLinkTap: action.navigationType == .linkActivated,
            asksToDownload: action.shouldPerformDownload
        )
        let route = Routing.route(request, keel: address)
        if route == .stay, action.request.url?.scheme?.hasPrefix("http") == true {
            newWindow.began()
            webView.load(action.request)
        } else if follow(route, for: action.request.url) == .download {
            webView.startDownload(using: action.request) { [downloads] download in downloads.track(download) }
        }
        return nil
    }

    /// Acts on a route the web view does not carry out itself, and says what the web view should do with the load.
    private func follow(
        _ route: Route,
        for url: URL?
    ) -> WKNavigationActionPolicy {
        switch route {
        case .stay:
            return .allow
        case .download:
            // The share sheet is itself the person's choice: a file a script hands out goes nowhere until they pick.
            return .download
        case .openInSafari:
            if let url { decideLeaving(route, to: url) }
            return .cancel
        case .ignore:
            return .cancel
        }
    }

    private func decideLeaving(
        _ route: Route,
        to url: URL
    ) {
        switch Leaving.decide(
            hasDrawn: hasDrawn,
            isSheetUp: signIn.isRunning || store.isRunning,
            secondsSinceTouch: touches.secondsSinceLastTouch,
            secondsSinceStay: stayedAt.map { Date().timeIntervalSince($0) }
        ) {
        case .go:
            leave(route, to: url)
        case .ask:
            askToLeave(route, to: url)
        case .drop:
            break
        case .hold:
            heldLeave = (route, url)
            showUnreachable(.elsewhere(host: url.host ?? url.absoluteString))
        }
    }

    private func leave(
        _ route: Route,
        to url: URL
    ) {
        UIApplication.shared.open(url)
    }

    /// Nothing touched the screen: the page may be sending the person away by itself. Anything already on screen (a
    /// share sheet, another question) wins, and the request is dropped.
    private func askToLeave(
        _ route: Route,
        to url: URL
    ) {
        guard presentedViewController == nil else { return }
        // The address on a line of its own, so a long one wraps without the hyphens the text would otherwise get.
        let alert = UIAlertController(
            title: "Leave Keel?",
            message: "Keel wants to open this page in Safari:\n\(url.host ?? "another page")",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "Stay", style: .cancel) { [weak self] _ in self?.stayedAt = Date() })
        alert.addAction(UIAlertAction(title: "Open", style: .default) { [weak self] _ in self?.leave(route, to: url) })
        present(alert, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor response: WKNavigationResponse
    ) async -> WKNavigationResponsePolicy {
        let http = response.response as? HTTPURLResponse
        let isFile = Routing.isDownload(
            contentDisposition: http?.value(forHTTPHeaderField: "Content-Disposition"),
            canShowType: response.canShowMIMEType,
            mimeType: response.response.mimeType,
            answersNewWindow: newWindow.answers(isMainFrame: response.isForMainFrame)
        )
        guard response.isForMainFrame else { return isFile ? .download : .allow }
        switch LoadFailure.answer(status: http?.statusCode ?? 200, isFile: isFile, hasDrawn: hasDrawn) {
        case .show:
            return isFile ? .download : .allow
        case .screen(let kind):
            showUnreachable(kind)
            return .cancel
        case .keepPage:
            tellPageCouldNotOpen()
            return .cancel
        }
    }

    /// An error page was refused in place of Keel, which stays as it was.
    private func tellPageCouldNotOpen() {
        guard presentedViewController == nil else { return }
        let alert = UIAlertController(
            title: "That page didn\u{2019}t open",
            message: "Keel\u{2019}s server answered with an error. Try again in a moment.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        navigationAction: WKNavigationAction,
        didBecome download: WKDownload
    ) {
        downloads.track(download)
    }

    func webView(
        _ webView: WKWebView,
        navigationResponse: WKNavigationResponse,
        didBecome download: WKDownload
    ) {
        downloads.track(download)
    }

    // MARK: Reaching Keel

    /// Another page, or the same one anew, has taken the place of the one that was there.
    func webView(
        _ webView: WKWebView,
        didCommit navigation: WKNavigation!
    ) {
        pageLeft()
    }

    /// What the page asked of the system has nobody left to answer, and a click on it says nothing of the next one.
    private func pageLeft() {
        lastClick = nil
        signIn.pageLeft()
        store.pageLeft()
    }

    func webView(
        _ webView: WKWebView,
        didFinish navigation: WKNavigation!
    ) {
        // Loaded is not drawn: a page whose scripts did not arrive loads and draws nothing. Only Keel's own signal
        // reveals it (`reportFirstDrawing`), and the time limit covers the rest.
        _ = draw.pageFinished()
    }

    func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        if LoadFailure.showsUnreachable(error, hasDrawn: hasDrawn) { showUnreachable() }
    }

    /// A load that had started arriving and then failed, such as a connection dropped half way through the page.
    func webView(
        _ webView: WKWebView,
        didFail navigation: WKNavigation!,
        withError error: Error
    ) {
        if LoadFailure.showsUnreachable(error, hasDrawn: hasDrawn) { showUnreachable() }
    }

    /// The page's process was stopped, by the system to free memory or by a crash: what was on screen is gone.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        pageLeft()
        // Back where the person was, if that was Keel's own page.
        let current = webView.url.flatMap { Routing.isKeel($0, keel: address) ? $0 : nil }
        draw = FirstDraw()
        webView.alpha = 0
        load(current)
    }

    /// A long press anywhere gives no menu: its actions (Email, Message, Call, Open Link, Share) would act without the
    /// app's routing.
    func webView(
        _ webView: WKWebView,
        contextMenuConfigurationFor elementInfo: WKContextMenuElementInfo
    ) async -> UIContextMenuConfiguration? {
        nil
    }
}

/// Records when a finger last left the web view, the only proof the app has that a person, not a script, started a
/// navigation. It never recognises anything, so the web view's own gestures work as before.
final class TouchRecorder: UIGestureRecognizer, UIGestureRecognizerDelegate {
    private var lastTouch: Date?

    init() {
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
        delegate = self
    }

    var secondsSinceLastTouch: TimeInterval? {
        lastTouch.map { Date().timeIntervalSince($0) }
    }

    override func touchesEnded(
        _ touches: Set<UITouch>,
        with event: UIEvent
    ) {
        lastTouch = Date()
        state = .failed
    }

    override func touchesCancelled(
        _ touches: Set<UITouch>,
        with event: UIEvent
    ) {
        // The web view's own gesture took the touch over; a finger still touched the screen.
        lastTouch = Date()
        state = .failed
    }

    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool {
        true
    }
}

/// The web view's content controller keeps its message handlers alive, so it holds the controller through this.
private final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?

    init(_ target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

/// The web view, with the system's ways out of the app taken off its menus: selected text offers Copy (and the editing
/// actions in a field), not Look Up, Translate, Search Web or Share, which open other apps and sites past the routing.
final class KeelWebView: WKWebView {
    override func buildMenu(with builder: UIMenuBuilder) {
        super.buildMenu(with: builder)
        builder.remove(menu: .lookup)
        builder.remove(menu: .share)
    }

    /// The drag interaction lives on the web view's content view, so it is found by walking down from the web view.
    static func disableDragging(in view: UIView) {
        for interaction in view.interactions {
            (interaction as? UIDragInteraction)?.isEnabled = false
        }
        for subview in view.subviews { disableDragging(in: subview) }
    }
}
