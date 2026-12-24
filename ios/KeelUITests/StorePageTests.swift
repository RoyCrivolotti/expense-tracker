import StoreKitTest
import XCTest

/// A purchase as it starts from a page: a tap on the page, the channel, Apple's own screens and what the page hears. The
/// page is the plain one of `StorePage`, in the app's own screen, and shows every answer as it came.
@MainActor
final class StorePageTests: StoreTestCase {
    private var said: XCUIElement { line("answer: ") }
    private var listed: XCUIElement { line("held: ") }
    private var open: XCUIElement { app.webViews.buttons["Open the store"] }

    private func line(_ start: String) -> XCUIElement {
        app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", start)).firstMatch
    }

    private func launchPage(_ arguments: [String] = []) throws {
        app.terminate()
        app.launchArguments = ["-StorePage"] + arguments
        app.launch()
        try wait(for: open, "hittable == true")
        try expect(listed, toSay: "[]")
    }

    private func openStore() throws {
        open.tap()
        try wait(for: subscribe, "hittable == true")
    }

    private func bought() throws -> String {
        String(try XCTUnwrap(store.allTransactions().first).identifier)
    }

    func testATapOnThePageBuysAndThePageHearsTheIdAndNoMore() throws {
        try launchPage()
        try openStore()
        subscribe.tap()
        try expect(said, toSay: "purchased")
        let id = try bought()
        let answer = said.label
        for part in [#""ok":true"#, #""transactions":[{"transactionId":"\#(id)"}]"#] {
            XCTAssertTrue(answer.contains(part), answer)
        }
        XCTAssertLessThan(answer.count, 100, answer)
        try expect(listed, toSay: #"["\#(id)"]"#)

        // This Apple account has one now, so nothing opens, for whoever asks.
        open.tap()
        try expect(said, toSay: "alreadySubscribed")
        XCTAssertTrue(said.label.contains(id) && !subscribe.exists)

        app.webViews.buttons["Acknowledge"].tap()
        try expect(listed, toSay: "[]")
        try launchPage()
    }

    func testClosingTheScreenReachesThePageAndItCanOpenAgain() throws {
        try launchPage()
        for _ in 0..<2 {
            try openStore()
            close.tap()
            try expect(said, toSay: "cancelled")
        }
        XCTAssertTrue(store.allTransactions().isEmpty)
    }

    func testAFailureReachesThePageOnceThePersonHasClosedTheScreen() async throws {
        try launchPage()
        try await store.setSimulatedError(.generic(.unknown), forAPI: .purchase)
        try openStore()
        subscribe.tap()
        try wait(for: app.alerts["The purchase didn\u{2019}t go through"], "exists == true")
        app.alerts.buttons["OK"].tap()
        close.tap()
        try expect(said, toSay: #""outcome":"failed""#)
        XCTAssertTrue(said.label.contains(#""why":"failed""#), said.label)
    }

    /// The plans never open. The app says why, and the page hears that the person has been told. The local store turns
    /// most simulated errors into "unknown"; not being sold in the country it keeps.
    func testPlansThatNeverOpenAreExplainedAndThePageHearsSo() async throws {
        try launchPage()
        let cases: [(StoreKitError, String, String)] = [
            (.notAvailableInStorefront, "Keel isn\u{2019}t sold in your country", "not-sold-here"),
            (.networkError(URLError(.notConnectedToInternet)), "The plans didn\u{2019}t open", "failed"),
        ]
        for (error, title, why) in cases {
            try await store.setSimulatedError(.generic(error), forAPI: .loadProducts)
            open.tap()
            try wait(for: app.alerts[title], "exists == true")
            XCTAssertFalse(subscribe.exists)
            keepPicture("plans-did-not-open-\(why)")
            app.alerts.buttons["OK"].tap()
            try expect(said, toSay: #""outcome":"failed""#)
            XCTAssertTrue(said.label.contains(#""why":"\#(why)""#), said.label)
        }
        try await store.setSimulatedError(nil, forAPI: .loadProducts)
    }

    func testARestoreWithNothingToFindSaysSo() throws {
        try launchPage()
        app.webViews.buttons["Restore"].tap()
        try expect(said, toSay: "nothingToRestore")
    }

    /// The person leaves for another app while Apple's payment sheet is up, as to read a code from their bank. iOS takes
    /// that sheet away as if they had backed out, and the purchase screen is there to try again.
    func testGoingToAnotherAppMidPurchaseLosesNothing() throws {
        store.disableDialogs = false
        try launchPage()
        try openStore()
        subscribe.tap()
        let pay = system.buttons["pay-now"]
        try wait(for: pay, "hittable == true")
        XCUIDevice.shared.press(.home)
        try wait(for: pay, "exists == false")
        app.activate()
        try wait(for: subscribe, "enabled == true")
        XCTAssertTrue(store.allTransactions().isEmpty && !app.alerts.firstMatch.exists)
        subscribe.tap()
        try finish(pay)
        try expect(said, toSay: "purchased")
        try expect(listed, toSay: try bought())
    }

    /// The page goes while Apple has the purchase in hand. The purchase ends, its screen goes, and the new page, which
    /// asked as it started, is told of it.
    func testAPageThatIsReplacedMidPurchaseDoesNotLoseIt() throws {
        store.disableDialogs = false
        try launchPage(["-StorePageAgain"])
        try openStore()
        subscribe.tap()
        let pay = system.buttons["pay-now"]
        try wait(for: pay, "hittable == true")
        sleep(2)
        try finish(pay)
        try wait(for: open, "hittable == true")
        try expect(listed, toSay: #"["\#(try bought())"]"#)
        XCTAssertFalse(subscribe.exists || said.exists)
    }

    /// Pays, and answers what Apple may say after it.
    private func finish(_ pay: XCUIElement) throws {
        try tapAway(pay)
        let ok = system.alerts.buttons["OK"]
        if ok.waitForExistence(timeout: 5) { try tapAway(ok) }
    }

    func testManageOpensApplesSheetAndThePageHearsWhenItHasClosed() async throws {
        // Keel is an iPhone app (TARGETED_DEVICE_FAMILY = 1). On an iPad it runs in a window, and Apple's sheet is a card in
        // the middle of the screen with its close button elsewhere, so the tap by place below would land on the page.
        let model = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] ?? UIDevice.current.model
        try XCTSkipIf(model.hasPrefix("iPad"), "Taps Apple's close button where it sits on an iPhone")
        _ = try await store.buyProduct(identifier: "test_monthly")
        app.terminate()
        app.launchArguments = ["-StorePage"]
        app.launch()
        try wait(for: open, "hittable == true")
        app.webViews.buttons["Manage"].tap()
        // Apple's sheet belongs to another process, where XCTest finds nothing by name, so its close button is tapped by
        // place until the page hears. Nothing of the page's is there.
        let closeSheet = app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.118))
        let hasClosed = NSPredicate(format: "label CONTAINS %@", #"{"ok":true}"#)
        for _ in 0..<10 {
            XCTAssertFalse(app.alerts.firstMatch.exists)
            let heard = XCTNSPredicateExpectation(predicate: hasClosed, object: said)
            if await XCTWaiter().fulfillment(of: [heard], timeout: 5) == .completed { return }
            keepPicture("manage")
            closeSheet.tap()
        }
        throw Stop(description: "The page never heard: \(said.label)")
    }
}
