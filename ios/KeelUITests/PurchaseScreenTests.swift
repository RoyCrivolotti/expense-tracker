import StoreKitTest
import XCTest

/// The purchase screen as a person meets it: Apple's own buttons, tapped, against Xcode's local store. The app runs
/// with `StoreBench`, which opens the screen and shows what came of it.
@MainActor
final class PurchaseScreenTests: XCTestCase {
    private static let tag = "00000000-0000-4000-8000-000000000001"
    private static let what = "Keel keeps your spending, budgets and goals in one place, on your iPhone and on the web."
    private static let withFreeMonth =
        "\(what) Your first month is free. After that it renews at the price shown unless you cancel before it renews."
    private static let withoutFreeMonth = "\(what) It renews at the price shown unless you cancel before it renews."

    /// Thrown to end a test. `continueAfterFailure = false` hangs a test that is `async`.
    private struct Stop: Error, CustomStringConvertible {
        let description: String
    }

    private let app = XCUIApplication()
    private var store: SKTestSession!

    /// Puts the app on an empty local store. The store cannot be set up for an app the simulator has never run, which
    /// XCTest only logs; the app then asks Apple's sandbox, which knows no such plans. Once it has run, it can.
    override func setUp() async throws {
        var last: (any Error)?
        for _ in 0..<3 {
            store = try SKTestSession(configurationFileNamed: "Keel")
            store.resetToDefaultState()
            store.clearTransactions()
            store.disableDialogs = true
            do {
                try launch(limit: 20)
                return try expect(unfinished, toSay: "none")
            } catch { last = error }
        }
        throw last ?? Stop(description: "Not launched")
    }

    override func tearDown() async throws {
        app.terminate()
        store.resetToDefaultState()
        store.clearTransactions()
    }

    private var answer: XCUIElement { app.staticTexts["answer"] }
    private var unfinished: XCUIElement { app.staticTexts["unfinished"] }
    private var freeMonth: XCUIElement { app.staticTexts["freeMonth"] }
    private var subscribe: XCUIElement { app.buttons["Subscription Store View Button"] }
    private var restore: XCUIElement { app.buttons["Restore Purchases"] }
    private var close: XCUIElement { app.buttons["Close"] }
    /// Apple's own sheets and questions belong to the system, not to the app.
    private let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    /// Waits until the app has the local store's plans, and knows what this test has done to the free month and no
    /// longer what the one before did.
    private func launch(
        _ arguments: [String] = [],
        freeMonth state: String = "available",
        limit: TimeInterval = 60
    ) throws {
        app.launchArguments = ["-StoreBench"] + arguments
        app.launch()
        try expect(freeMonth, toSay: state, limit: limit)
    }

    private func openScreen() throws {
        app.buttons["Open the purchase screen"].tap()
        try wait(for: subscribe, "exists == true")
    }

    /// Taps until it is gone. XCTest waits for the app to stop moving but not for the system's sheets, and a tap on one
    /// that is still sliding in misses.
    private func tapAway(_ element: XCUIElement) throws {
        try wait(for: element, "hittable == true")
        for _ in 0..<10 {
            if element.exists, element.isHittable { element.tap() }
            if element.waitForNonExistence(timeout: 2) { return }
        }
        throw Stop(description: "Still on screen: \(element.label)")
    }

    /// The limit is only what a failure costs. On a busy Mac XCTest can take 15 seconds between two looks.
    private func wait(
        for element: XCUIElement,
        _ condition: String,
        _ value: CVarArg = 0,
        limit: TimeInterval = 60
    ) throws {
        let met = XCTNSPredicateExpectation(predicate: NSPredicate(format: condition, value), object: element)
        guard XCTWaiter().wait(for: [met], timeout: limit) == .completed else {
            throw Stop(description: "Never \(condition) \(value): \(element.exists ? element.label : "not on screen")")
        }
    }

    private func expect(
        _ element: XCUIElement,
        toSay text: String,
        limit: TimeInterval = 60
    ) throws {
        try wait(for: element, "label CONTAINS %@", text, limit: limit)
    }

    private func keepPicture(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }

    func testAPurchaseIsTaggedAndWaitsAcrossAKillUntilItIsAcknowledged() throws {
        try openScreen()
        subscribe.tap()
        try expect(answer, toSay: "purchased(")
        try expect(unfinished, toSay: "test_monthly \(Self.tag)")
        let held = unfinished.label

        app.terminate()
        app.launch()
        try expect(unfinished, toSay: "test_monthly \(Self.tag)")
        XCTAssertEqual(unfinished.label, held)

        app.buttons["Acknowledge all"].tap()
        try expect(unfinished, toSay: "none")
        app.terminate()
        app.launch()
        try expect(unfinished, toSay: "none")
    }

    func testClosingOrSwipingAwayIsACancelAndBuysNothing() throws {
        try openScreen()
        close.tap()
        try expect(answer, toSay: "cancelled")
        try openScreen()
        app.navigationBars.firstMatch.swipeDown(velocity: .fast)
        try expect(answer, toSay: "cancelled")
        XCTAssertTrue(store.allTransactions().isEmpty)
    }

    func testBackingOutOfApplesQuestionReturnsToTheScreen() async throws {
        store.disableDialogs = false
        try openScreen()
        subscribe.tap()
        let cancel = system.buttons["dismiss"]
        try wait(for: cancel, "exists == true")
        XCTAssertFalse(close.isEnabled)
        try tapAway(cancel)
        try wait(for: close, "enabled == true")
        XCTAssertTrue(subscribe.exists)
        XCTAssertFalse(app.alerts.firstMatch.exists)
        close.tap()
        try expect(answer, toSay: "cancelled")
    }

    func testAFailedPurchaseSaysSoAndKeepsTheScreen() async throws {
        try await store.setSimulatedError(.generic(.networkError(URLError(.notConnectedToInternet))), forAPI: .purchase)
        try openScreen()
        subscribe.tap()
        try wait(for: app.alerts["The purchase didn\u{2019}t go through"], "exists == true")
        keepPicture("purchase-failed")
        app.alerts.buttons["OK"].tap()
        XCTAssertTrue(subscribe.exists)
    }

    func testAskToBuyWaitsForApproval() throws {
        store.askToBuyEnabled = true
        try openScreen()
        subscribe.tap()
        try expect(answer, toSay: "awaitingApproval")
        try expect(unfinished, toSay: "none")
        let asked = try XCTUnwrap(store.allTransactions().first)
        try store.approveAskToBuyTransaction(identifier: asked.identifier)
        try expect(unfinished, toSay: "test_monthly \(Self.tag)")
    }

    func testRestoreHandsOverARunningSubscription() async throws {
        let bought = try await store.buyProduct(identifier: "test_yearly")
        try openScreen()
        restore.tap()
        try expect(answer, toSay: "restored([\"\(bought.id)\"])")
    }

    func testRestoreWithNothingToFindSaysSo() throws {
        try openScreen()
        restore.tap()
        try wait(for: app.alerts["Nothing to restore"], "exists == true")
        keepPicture("nothing-to-restore")
        app.alerts.buttons["OK"].tap()
        close.tap()
        try expect(answer, toSay: "cancelled")
    }

    /// Apple asks who is restoring, which keeps the restore going until it is answered.
    func testNoPurchaseCanStartWhileARestoreRuns() throws {
        store.disableDialogs = false
        try openScreen()
        restore.tap()
        let cancel = system.alerts.buttons["Cancel"]
        try wait(for: cancel, "exists == true")
        for button in [subscribe, restore, close] { XCTAssertFalse(button.isEnabled, button.label) }
        try tapAway(cancel)
        for button in [subscribe, restore, close] { try wait(for: button, "enabled == true") }
        XCTAssertFalse(app.alerts.firstMatch.exists)
    }

    /// Bought on another phone while a finger holds this screen half way down. Letting go brings the screen back up,
    /// and it has to leave all the same. XCTest can do nothing else while it holds, so the purchase is started before
    /// and timed to land meanwhile; one that lands early or late closes the screen the ordinary way.
    func testAPurchaseFromElsewhereDuringAHalfSwipeStillClosesTheScreen() async throws {
        try openScreen()
        let tag = try XCTUnwrap(UUID(uuidString: Self.tag))
        let store = try XCTUnwrap(store)
        let buying = Task.detached {
            try await Task.sleep(for: .seconds(2))
            _ = try await store.buyProduct(identifier: "test_monthly", options: [.appAccountToken(tag)])
        }
        let bar = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1))
        let lower = bar.withOffset(CGVector(dx: 0, dy: 120))
        bar.press(forDuration: 0.1, thenDragTo: lower, withVelocity: .slow, thenHoldForDuration: 6)
        try await buying.value
        try expect(answer, toSay: "purchased(")
    }

    /// The pictures of the screen, and the sentence about the free month in each.
    func testTheScreenWithAndWithoutTheFreeMonth() async throws {
        try look("free-month", says: Self.withFreeMonth)
        let bought = try await store.buyProduct(identifier: "test_monthly")
        try store.disableAutoRenewForTransaction(identifier: UInt(bought.id))
        try store.expireSubscription(productIdentifier: "test_monthly")
        try look("no-free-month", says: Self.withoutFreeMonth, freeMonth: "used")
    }

    private func look(
        _ name: String,
        says header: String,
        freeMonth: String = "available"
    ) throws {
        let largestText = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        for (suffix, arguments) in [("light", []), ("dark", ["-StoreBenchDark"]), ("largest-text", largestText)] {
            try launch(arguments, freeMonth: freeMonth)
            try openScreen()
            // By a predicate: a query by name takes 128 characters at most.
            let said = app.staticTexts.matching(NSPredicate(format: "label == %@", header)).firstMatch
            try wait(for: said, "exists == true")
            XCTAssertTrue(app.buttons["Terms of Service"].exists && app.buttons["Privacy Policy"].exists)
            keepPicture("\(name)-\(suffix)")
        }
    }
}
