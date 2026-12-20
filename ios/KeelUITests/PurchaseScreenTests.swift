import StoreKitTest
import XCTest

/// The purchase screen as a person meets it: Apple's own buttons, tapped, against Xcode's local store. The app runs
/// with `StoreBench`, which opens the screen and shows what came of it.
@MainActor
final class PurchaseScreenTests: StoreTestCase {
    private static let what = "Keel keeps your spending, budgets and goals in one place, on your iPhone and on the web."
    private static let withFreeMonth =
        "\(what) Your first month is free. After that it renews at the price shown unless you cancel before it renews."
    private static let withoutFreeMonth = "\(what) It renews at the price shown unless you cancel before it renews."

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
