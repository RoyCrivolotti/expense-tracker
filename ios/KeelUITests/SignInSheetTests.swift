import XCTest

/// Signing in as a person meets it: the system's question, its sheet and the page that stands in for Apple and Google,
/// against a Keel served on this Mac by `SIGN_IN=1 npm run serve:demo-build`. Skipped when none answers.
@MainActor
final class SignInSheetTests: XCTestCase {
    private struct Stop: Error, CustomStringConvertible {
        let description: String
    }

    private static let keel = URL(string: "http://localhost:8790/")!
    /// Ends every session (`end`) or lets it run out (`lose`), as `scripts/serve-demo-build.mjs` says.
    private static let control = URL(string: "http://localhost:8791/")!

    private let app = XCUIApplication()
    /// The system's question before the sheet belongs to the system.
    private let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() async throws {
        let status = try? await URLSession.shared.data(from: Self.keel.appending(path: "api/access/status"))
        let isSignedOut = (status?.1 as? HTTPURLResponse)?.statusCode == 401
        try XCTSkipUnless(isSignedOut, "Run SIGN_IN=1 npm run serve:demo-build first (docs/IOS-APP.md)")
        try await start(after: "end")
        // Signed in by a server that has been started anew since: the app opens on its saved copy, which only a sign-in
        // it knows can be ended from here.
        if again.exists {
            try signInAgain()
            try await start(after: "end")
        }
        try wait(for: google)
    }

    override func tearDown() async throws {
        app.terminate()
    }

    /// Opens the app once every session is over in the way `how` names, up to the first thing it shows.
    private func start(after how: String) async throws {
        app.terminate()
        _ = try await URLSession.shared.data(from: Self.control.appending(path: how))
        app.launch()
        let first = NSPredicate(format: "label BEGINSWITH 'Sign in again' OR label == 'Continue with Google'")
        try wait(for: app.webViews.buttons.matching(first).firstMatch)
    }

    /// On the notice over a saved copy. Its label goes on with why.
    private var again: XCUIElement { inPages(startingWith: "Sign in again: ") }
    private var google: XCUIElement { app.webViews.buttons["Continue with Google"] }
    private var apple: XCUIElement { app.webViews.buttons["Continue with Apple"] }
    /// In the sheet, on the page that stands in for the provider: a link on Google's, a button on Apple's.
    private var agree: XCUIElement { inPages(startingWith: "Sign in as ") }
    private var closeSheet: XCUIElement { app.buttons["Close"] }
    private var question: XCUIElement { system.alerts.firstMatch }
    private var ledger: XCUIElement { app.webViews.buttons["Refresh data"] }
    private var saysCancelled: XCUIElement { app.webViews.staticTexts["Sign-in was cancelled."] }

    private func inPages(startingWith text: String) -> XCUIElement {
        let matches = NSPredicate(format: "label BEGINSWITH %@", text)
        return app.webViews.descendants(matching: .any).matching(matches).firstMatch
    }

    /// The limit is only what a failure costs.
    private func wait(
        for element: XCUIElement,
        _ condition: String = "exists == true"
    ) throws {
        let met = XCTNSPredicateExpectation(predicate: NSPredicate(format: condition), object: element)
        guard XCTWaiter().wait(for: [met], timeout: 60) == .completed else {
            throw Stop(description: "Never \(condition): \(element)")
        }
    }

    /// Taps until it is gone. XCTest does not wait for the system's sheets, and a tap on one still sliding in misses.
    private func tapAway(_ element: XCUIElement) throws {
        try wait(for: element, "hittable == true")
        for _ in 0..<10 {
            if element.exists, element.isHittable { element.tap() }
            if element.waitForNonExistence(timeout: 2) { return }
        }
        throw Stop(description: "Still on screen: \(element)")
    }

    /// Presses until the page takes it, which turns the button off: Keel's opening covers the screen at first, and a
    /// tap then goes to the opening.
    private func press(_ button: XCUIElement) throws {
        for _ in 0..<20 {
            if button.isEnabled { button.tap() }
            let taken = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == false"), object: button)
            if XCTWaiter().wait(for: [taken], timeout: 3) == .completed { return }
        }
        throw Stop(description: "Never taken: \(button)")
    }

    private func openSheet(_ button: XCUIElement) throws {
        try press(button)
        try tapAway(question.buttons["Continue"])
        try wait(for: agree, "hittable == true")
    }

    private func signInAgain() throws {
        for _ in 0..<20 where !apple.exists {
            again.tap()
            _ = apple.waitForExistence(timeout: 3)
        }
        try openSheet(apple)
        try tapAway(agree)
        try wait(for: again, "exists == false")
        try wait(for: ledger)
    }

    private func keepPicture(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }

    func testSigningInWithGoogleLastsAcrossARelaunch() throws {
        try press(google)
        try wait(for: question, "hittable == true")
        XCTAssertTrue(question.label.contains("Wants to Use") && question.label.contains("Keel"), question.label)
        keepPicture("question")
        try tapAway(question.buttons["Continue"])
        try wait(for: agree, "hittable == true")
        keepPicture("sheet")
        try tapAway(agree)
        try wait(for: ledger)
        XCTAssertFalse(google.exists)
        keepPicture("signed-in")

        app.terminate()
        app.launch()
        try wait(for: ledger)
        XCTAssertFalse(google.exists)
    }

    /// Apple sends the person back with a form its page posts, not a link.
    func testSigningInWithApple() throws {
        try openSheet(apple)
        try tapAway(agree)
        try wait(for: ledger)
    }

    /// A session that ran out leaves the saved copy on screen, and the sign-in opens over it.
    func testSigningInAgainOverTheSavedCopy() async throws {
        try openSheet(google)
        try tapAway(agree)
        try wait(for: ledger)
        try await start(after: "lose")
        XCTAssertTrue(again.exists)
        try signInAgain()
        XCTAssertFalse(again.exists || google.exists)
    }

    func testClosingTheQuestionOrTheSheetIsACancelAndTheNextTryWorks() throws {
        try press(google)
        try tapAway(question.buttons["Cancel"])
        try wait(for: saysCancelled)
        XCTAssertTrue(google.isEnabled && apple.isEnabled)

        try openSheet(google)
        try tapAway(closeSheet)
        try wait(for: saysCancelled)
        keepPicture("cancelled")

        try openSheet(google)
        try tapAway(agree)
        try wait(for: ledger)
    }

    /// The server's own word for it comes back, and not a hand-over.
    func testCancellingAtTheProviderClosesTheSheet() throws {
        try openSheet(google)
        let cancel = app.webViews.links["Cancel"]
        try tapAway(cancel)
        try wait(for: saysCancelled)
        XCTAssertFalse(closeSheet.exists)
    }

    /// Addresses like the one the sheet waits for, with a code of the right shape: one opened in Safari while the sheet
    /// is up, and one handed to the app itself, which XCTest does by starting it anew.
    func testAnAddressFromOutsideNeitherEndsASignInNorStartsOne() throws {
        let query = [URLQueryItem(name: "h", value: String(String(repeating: "aB3_-", count: 9).prefix(43)))]
        try openSheet(google)
        XCUIDevice.shared.system.open(Self.keel.appending(path: "api/auth/ios/return").appending(queryItems: query))
        app.activate()
        try wait(for: agree, "hittable == true")
        XCTAssertTrue(app.webViews.staticTexts["Opening Google\u{2026}"].exists)

        app.open(URL(string: "keel-dev:/signed-in")!.appending(queryItems: query))
        try wait(for: google, "enabled == true")
        XCTAssertFalse(ledger.exists || app.alerts.firstMatch.exists)
        try openSheet(google)
        try tapAway(agree)
        try wait(for: ledger)
    }
}
