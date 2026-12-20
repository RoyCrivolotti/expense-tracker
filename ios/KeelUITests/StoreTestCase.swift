import StoreKitTest
import XCTest

/// What every UI test of the purchase needs: the app on an empty local store of Xcode's, and Apple's buttons.
@MainActor
class StoreTestCase: XCTestCase {
    static let tag = "00000000-0000-4000-8000-000000000001"

    /// Thrown to end a test. `continueAfterFailure = false` hangs a test that is `async`.
    struct Stop: Error, CustomStringConvertible {
        let description: String
    }

    let app = XCUIApplication()
    var store: SKTestSession!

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

    var answer: XCUIElement { app.staticTexts["answer"] }
    var unfinished: XCUIElement { app.staticTexts["unfinished"] }
    var freeMonth: XCUIElement { app.staticTexts["freeMonth"] }
    var subscribe: XCUIElement { app.buttons["Subscription Store View Button"] }
    var restore: XCUIElement { app.buttons["Restore Purchases"] }
    var close: XCUIElement { app.buttons["Close"] }
    /// Apple's own sheets and questions belong to the system, not to the app.
    let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    /// Waits until the app has the local store's plans, and knows what this test has done to the free month and no
    /// longer what the one before did.
    func launch(
        _ arguments: [String] = [],
        freeMonth state: String = "available",
        limit: TimeInterval = 60
    ) throws {
        app.launchArguments = ["-StoreBench"] + arguments
        app.launch()
        try expect(freeMonth, toSay: state, limit: limit)
    }

    func openScreen() throws {
        app.buttons["Open the purchase screen"].tap()
        try wait(for: subscribe, "exists == true")
    }

    /// Taps until it is gone. XCTest waits for the app to stop moving but not for the system's sheets, and a tap on one
    /// that is still sliding in misses.
    func tapAway(_ element: XCUIElement) throws {
        try wait(for: element, "hittable == true")
        for _ in 0..<10 {
            if element.exists, element.isHittable { element.tap() }
            if element.waitForNonExistence(timeout: 2) { return }
        }
        throw Stop(description: "Still on screen: \(element.label)")
    }

    /// The limit is only what a failure costs. On a busy Mac XCTest can take 15 seconds between two looks.
    func wait(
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

    func expect(
        _ element: XCUIElement,
        toSay text: String,
        limit: TimeInterval = 60
    ) throws {
        try wait(for: element, "label CONTAINS %@", text, limit: limit)
    }

    func keepPicture(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
