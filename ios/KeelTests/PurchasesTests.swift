import StoreKit
import StoreKitTest
import Testing
import UIKit

@testable import Keel

/// The purchase against Xcode's local store. One at a time: the store belongs to the whole app.
@Suite(.serialized) @MainActor struct PurchasesTests {
    nonisolated static let ids = ["test_monthly", "test_yearly"]
    /// A new one for each test: the store can still be handing over an earlier test's purchase.
    let tag = UUID().uuidString.lowercased()

    /// Loads through StoreKit, and counts how often it was asked.
    @MainActor final class Loader {
        var calls = 0
        var gate: (() async -> Void)?
        func load(_ ids: [String]) async throws -> [Product] {
            calls += 1
            await gate?()
            return try await Product.products(for: ids)
        }
    }

    let store: SKTestSession
    let loader = Loader()
    let purchases: Purchases
    let presenter: UIViewController

    init() async throws {
        store = try SKTestSession(configurationFileNamed: "Keel")
        purchases = Purchases(productIDs: Self.ids, load: loader.load)
        presenter = UIViewController()
        try await reset(store)
        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let root = try #require(scene.windows.first?.rootViewController)
        root.children.forEach { $0.removeFromParent() }
        if root.presentedViewController != nil {
            await withCheckedContinuation { done in root.dismiss(animated: false) { done.resume() } }
        }
        presenter.modalPresentationStyle = .fullScreen
        await withCheckedContinuation { done in root.present(presenter, animated: false) { done.resume() } }
    }

    private func reset(_ store: SKTestSession) async throws {
        store.resetToDefaultState()
        store.clearTransactions()
        store.disableDialogs = true
        try #require(
            await Self.isOnTheLocalStore.value,
            "This app process is tied to Apple's sandbox. Run the tests again."
        )
        try await until("the last test's purchases are gone") { await purchases.unfinished().isEmpty }
    }

    /// The app's own listener asks StoreKit at launch, and the change to the local store takes a moment. On a simulator
    /// where no test has used the store yet it never comes while this process runs, so it is waited for once, and
    /// nothing is bought: that purchase would ask for an Apple account. The UI tests run first and start the app anew.
    private static let isOnTheLocalStore = Task {
        for _ in 0..<600 {
            if let plans = try? await Product.products(for: ids), plans.count == ids.count { return true }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return false
    }

    private func until(
        _ what: String,
        _ condition: () async throws -> Bool
    ) async throws {
        let limit = ContinuousClock.now + .seconds(60)
        while try await !condition() {
            try #require(ContinuousClock.now < limit, "Gave up waiting until \(what)")
            try await Task.sleep(for: .milliseconds(50))
        }
    }

    private func visit(
        freeMonth: FreeMonth = .unknown,
        restore: @escaping PurchaseVisit.RestoreCall = Purchases.restore
    ) async throws -> PurchaseVisit {
        let plans = try await Product.products(for: Self.ids)
        let tag = try #require(UUID(uuidString: tag))
        return PurchaseVisit(tag: tag, plans: plans, freeMonth: freeMonth, restore: restore)
    }

    /// Buys as Apple's view does, with the options the screen gives it and the result handed back.
    private func buy(
        _ id: String = "test_monthly",
        on visit: PurchaseVisit
    ) async throws {
        let plan = try #require(visit.plans.first { $0.id == id })
        visit.purchaseStarted()
        do {
            visit.purchaseEnded(.success(try await plan.purchase(options: visit.options)))
        } catch {
            visit.purchaseEnded(.failure(error))
        }
    }

    /// A test that gives up half way must not leave `open` waiting for a screen nobody will close.
    private func takeAway() {
        presenter.dismiss(animated: false)
    }

    private func expectBusy(over other: UIViewController) async {
        let giveUp = Task {
            try await Task.sleep(for: .seconds(5))
            takeAway()
        }
        await #expect(throws: Purchases.Failure.busy) { try await purchases.open(tag: tag, over: other) }
        giveUp.cancel()
    }

    private static func idBought(_ outcome: Purchases.Outcome) -> String? {
        guard case .purchased(let id) = outcome else { return nil }
        return id
    }

    private func held() async -> [Transaction] {
        var held: [Transaction] = []
        for await transaction in Transaction.unfinished { held.append(transaction.unsafePayloadValue) }
        return held
    }

    // MARK: Buying

    @Test(arguments: ids) func aPurchaseCarriesTheTagAndStaysUnfinishedUntilAcknowledged(plan: String) async throws {
        let visit = try await visit()
        try await buy(plan, on: visit)
        let transaction = try #require(try await Self.one { await held().first { $0.productID == plan } })
        #expect(visit.outcome == .purchased(String(transaction.id)))
        #expect(transaction.appAccountToken == UUID(uuidString: tag))
        #expect(transaction.productID == plan)
        #expect(await purchases.unfinished() == [String(transaction.id)])

        await #expect(throws: Purchases.Failure.notHeld) { try await purchases.acknowledge("999999") }
        #expect(await purchases.unfinished().count == 1)
        try await purchases.acknowledge(String(transaction.id))
        #expect(await purchases.unfinished().isEmpty)
        await #expect(throws: Purchases.Failure.notHeld) { try await purchases.acknowledge(String(transaction.id)) }
    }

    @Test func theLaunchListenerFinishesNothing() async throws {
        let listening = Purchases(productIDs: Self.ids)
        listening.listen()
        let bought = try await store.buyProduct(identifier: "test_monthly")
        try store.forceRenewalOfSubscription(productIdentifier: "test_monthly")
        try await until("both months are held") {
            let held = await purchases.unfinished()
            return held.count == 2 && held.contains(String(bought.id))
        }
    }

    /// Xcode's local store drops a purchase from its list within the minute, and has it back when the app starts again.
    @Test func aPurchaseTheStoreNoLongerListsIsStillHeldUntilItIsAcknowledged() async throws {
        async let outcome = purchases.open(tag: tag, over: presenter)
        defer { takeAway() }
        try await until("the screen is up") { purchases.visit != nil }
        try await buy(on: try #require(purchases.visit))
        let bought = try #require(Self.idBought(try await outcome))
        store.clearTransactions()
        try await until("the store lists nothing") { await held().isEmpty }
        #expect(await purchases.unfinished() == [bought])
        try await purchases.acknowledge(bought)
        #expect(await purchases.unfinished().isEmpty)
        await #expect(throws: Purchases.Failure.notHeld) { try await purchases.acknowledge(bought) }
    }

    @Test func soIsOneThatCameFromElsewhere() async throws {
        purchases.listen()
        let elsewhere = String(try await store.buyProduct(identifier: "test_yearly").id)
        try await until("the listener has heard of it") { purchases.handed[elsewhere] != nil }
        store.clearTransactions()
        try await until("the store lists nothing") { await held().isEmpty }
        #expect(await purchases.unfinished() == [elsewhere])
    }

    // MARK: A page that goes

    @Test func closingWhileThePlansLoadOpensNothing() async throws {
        let (never, hold) = AsyncStream.makeStream(of: Void.self)
        defer { hold.finish() }
        loader.gate = { for await _ in never { return } }
        async let outcome = purchases.open(tag: tag, over: presenter)
        try await until("the plans are loading") { loader.calls == 1 }
        purchases.close()
        do {
            _ = try await outcome
            Issue.record("It opened")
        } catch { #expect(error as? Purchases.Failure == .cancelled) }
        #expect(presenter.presentedViewController == nil)
    }

    @Test func closingTakesTheScreenAwayUnlessAppleHasAPurchaseInHand() async throws {
        purchases.close()
        async let idle = purchases.open(tag: tag, over: presenter)
        defer { takeAway() }
        try await until("the screen is up") { purchases.visit != nil }
        purchases.close()
        #expect(try await idle == .cancelled)
        #expect(presenter.presentedViewController == nil)

        async let buying = purchases.open(tag: tag, over: presenter)
        defer { takeAway() }
        try await until("the screen is up") { purchases.visit != nil }
        let visit = try #require(purchases.visit)
        visit.purchaseStarted()
        purchases.close()
        try await Task.sleep(for: .milliseconds(500))
        #expect(presenter.presentedViewController is PurchaseScreen)
        visit.purchaseEnded(.success(try await visit.plans[0].purchase(options: visit.options)))
        let bought = try #require(Self.idBought(try await buying))
        #expect(await purchases.unfinished() == [bought])
        #expect(presenter.presentedViewController == nil)
    }

    @Test func backingOutKeepsTheScreenAndCanStillBuyTheOther() async throws {
        let visit = try await visit()
        for backedOut: Result<Product.PurchaseResult, any Error> in [
            .success(.userCancelled), .failure(StoreKitError.userCancelled),
        ] {
            visit.purchaseStarted()
            visit.purchaseEnded(backedOut)
            #expect(visit.outcome == nil)
            #expect(visit.notice == nil)
            #expect(!visit.isWorking)
        }
        try await buy("test_yearly", on: visit)
        #expect(await held().map(\.productID) == ["test_yearly"])
        #expect(visit.outcome != nil)
    }

    @Test func aFailedPurchaseSaysSoAndKeepsTheScreen() async throws {
        let visit = try await visit()
        try await store.setSimulatedError(.generic(.networkError(URLError(.timedOut))), forAPI: .purchase)
        try await buy(on: visit)
        #expect(visit.notice == .purchaseFailed)
        #expect(visit.outcome == nil)
        #expect(!visit.isWorking)
    }

    /// The errors are given by hand: Xcode's local store makes every one it is told to simulate for a purchase "unknown".
    @Test func eachFailureIsKeptByNameUntilTheNextTry() async throws {
        let failures: [(any Error, Purchases.Failure)] = [
            (StoreKitError.networkError(URLError(.notConnectedToInternet)), .offline),
            (URLError(.timedOut), .offline),
            (StoreKitError.notAvailableInStorefront, .notSoldHere),
            (Product.PurchaseError.purchaseNotAllowed, .notAllowed),
            (Product.PurchaseError.productUnavailable, .unavailable),
            (StoreKitError.unknown, .unavailable),
        ]
        let visit = try await visit()
        for (error, why) in failures {
            visit.purchaseStarted()
            #expect(visit.failure == nil)
            visit.purchaseEnded(.failure(error))
            #expect(visit.failure == why)
            #expect(visit.notice == .purchaseFailed)
        }
        visit.purchaseStarted()
        visit.purchaseEnded(.success(.userCancelled))
        #expect(visit.failure == nil)
    }

    @Test func closingTheScreenAfterAFailureSaysWhichItWas() async throws {
        async let outcome = purchases.open(tag: tag, over: presenter)
        defer { takeAway() }
        try await until("the screen is up") {
            (presenter.presentedViewController as? PurchaseScreen)?.isBeingPresented == false
        }
        let visit = try #require(purchases.visit)
        visit.purchaseStarted()
        visit.purchaseEnded(.failure(StoreKitError.networkError(URLError(.notConnectedToInternet))))
        let screen = try #require(presenter.presentedViewController)
        try await until("the alert is up") { screen.presentedViewController?.isBeingPresented == false }
        presenter.dismiss(animated: false)
        #expect(try await outcome == .failed(.offline))
    }

    @Test func askToBuyAwaitsApprovalAndTheApprovedPurchaseIsHeld() async throws {
        store.askToBuyEnabled = true
        let visit = try await visit()
        try await buy(on: visit)
        #expect(visit.outcome == .awaitingApproval)
        #expect(await purchases.unfinished().isEmpty)
        let asked = try #require(store.allTransactions().first)
        try store.approveAskToBuyTransaction(identifier: asked.identifier)
        try await until("the approval arrives") { await !purchases.unfinished().isEmpty }
        #expect(await held().first?.appAccountToken == UUID(uuidString: tag))
    }

    /// Apple stops a purchase for something settled elsewhere (new terms, a card). The purchase fails on the screen,
    /// and the transaction comes by the launch listener. Xcode's local store sends it before it is settled too, so this
    /// also meets the two in either order.
    @Test func aPurchaseInterruptedAndFinishedElsewhereEndsTheVisit() async throws {
        store.interruptedPurchasesEnabled = true
        purchases.listen()
        async let outcome = purchases.open(tag: tag, over: presenter)
        defer { takeAway() }
        try await until("the screen is up") { purchases.visit != nil }
        try await buy(on: try #require(purchases.visit))
        let stopped = try #require(store.allTransactions().first)
        store.interruptedPurchasesEnabled = false
        try store.resolveIssueForTransaction(identifier: stopped.identifier)
        #expect(try await outcome == .purchased(String(stopped.identifier)))
    }

    /// At many moments of the alert's way in, and of the screen's own. UIKit stops the app if the screen goes while
    /// either is moving.
    @Test(arguments: [false, true], [0, 1, 5, 20, 60, 150, 300, 600])
    func aPurchaseArrivingAsAQuestionOpensClosesBoth(
        whileTheScreenOpens: Bool,
        after ms: Int
    ) async throws {
        let own = try await store.buyProduct(
            identifier: "test_monthly",
            options: [.appAccountToken(try #require(UUID(uuidString: tag)))]
        )
        async let outcome = purchases.open(tag: tag, over: presenter)
        defer { takeAway() }
        try await until("the screen is up") {
            guard let screen = presenter.presentedViewController as? PurchaseScreen else { return false }
            return whileTheScreenOpens || !screen.isBeingPresented
        }
        let visit = try #require(purchases.visit)
        visit.notice = .purchaseFailed
        if ms > 0 { try await Task.sleep(for: .milliseconds(ms)) }
        visit.heard(own)
        #expect(try await outcome == .purchased(String(own.id)))
        #expect(presenter.presentedViewController == nil)
    }

    @Test func nothingIsAskedOnAScreenThatIsLeaving() async throws {
        let own = try await store.buyProduct(
            identifier: "test_monthly",
            options: [.appAccountToken(try #require(UUID(uuidString: tag)))]
        )
        async let outcome = purchases.open(tag: tag, over: presenter)
        defer { takeAway() }
        try await until("the screen is up") {
            (presenter.presentedViewController as? PurchaseScreen)?.isBeingPresented == false
        }
        let visit = try #require(purchases.visit)
        visit.heard(own)
        visit.purchaseEnded(.failure(StoreKitError.unknown))
        #expect(visit.notice == nil)
        #expect(try await outcome == .purchased(String(own.id)))
    }

    private static func one<T>(_ read: () async -> T?) async throws -> T? {
        for _ in 0..<1200 {
            if let value = await read() { return value }
            try await Task.sleep(for: .milliseconds(50))
        }
        return nil
    }

    // MARK: What the listener lets end a visit

    @Test func onlyThisUsersOwnGoodTransactionEndsAVisit() async throws {
        let visit = try await visit()
        let untagged = try await store.buyProduct(identifier: "test_monthly")
        visit.heard(untagged)
        #expect(visit.outcome == nil)
        store.clearTransactions()

        let other = UUID(uuidString: "00000000-0000-4000-8000-000000000002")!
        visit.heard(try await store.buyProduct(identifier: "test_monthly", options: [.appAccountToken(other)]))
        #expect(visit.outcome == nil)
        store.clearTransactions()

        let own = try await store.buyProduct(identifier: "test_monthly", options: visit.options)
        try store.refundTransaction(identifier: UInt(own.id))
        let refunded = try #require(
            try await Self.one {
                let latest = await Transaction.latest(for: "test_monthly")?.unsafePayloadValue
                return latest?.revocationDate == nil ? nil : latest
            }
        )
        visit.heard(refunded)
        #expect(visit.outcome == nil)
        store.clearTransactions()

        let ended = try await store.buyProduct(identifier: "test_monthly", options: visit.options)
        try store.expireSubscription(productIdentifier: "test_monthly")
        let expired = try #require(
            try await Self.one {
                let latest = await Transaction.latest(for: "test_monthly")?.unsafePayloadValue
                return latest?.id == ended.id && latest?.expirationDate ?? .distantFuture < Date() ? latest : nil
            }
        )
        visit.heard(expired)
        #expect(visit.outcome == nil)

        visit.heard(own)
        #expect(visit.outcome == .purchased(String(own.id)))
        visit.heard(try await store.buyProduct(identifier: "test_yearly", options: visit.options))
        #expect(visit.outcome == .purchased(String(own.id)), "a later one replaced the first answer")
    }

    // MARK: The free month

    @Test func theFreeMonthIsAvailableThenUsed() async throws {
        try await until("the earlier tests' months are forgotten") { await purchases.freeMonth() == .available }
        let bought = try await store.buyProduct(identifier: "test_monthly")
        #expect(bought.offer?.type == .introductory)
        try await until("Apple knows the month is used") { await purchases.freeMonth() == .used }
    }

    /// Apple documents that "eligible" may be true for a plan with no offer. Xcode's local store says false there, so
    /// that case is given by hand.
    @Test func eligibilityAloneIsNotAFreeMonth() {
        let full = FreeMonth.Terms(isEligible: true, hasFreeMonth: true)
        let noOffer = FreeMonth.Terms(isEligible: true, hasFreeMonth: false)
        let spent = FreeMonth.Terms(isEligible: false, hasFreeMonth: true)
        #expect(FreeMonth([full, full]) == .available)
        #expect(FreeMonth([noOffer, noOffer]) == .unknown)
        #expect(FreeMonth([full, noOffer]) == .unknown)
        #expect(FreeMonth([noOffer, full]) == .unknown)
        #expect(FreeMonth([spent, spent]) == .used)
        #expect(FreeMonth([full, spent]) == .used)
        #expect(FreeMonth([FreeMonth.Terms]()) == .unknown)
    }

    @Test(arguments: [ids, ["test_yearly"]])
    func noFreeMonthConfiguredIsNeverAvailable(without: [String]) async throws {
        let changed = try SKTestSession(contentsOf: try Self.configuration(withoutOffers: without))
        try await reset(changed)
        try await until("the plans lose their offer") {
            try await Product.products(for: without).allSatisfy { $0.subscription?.introductoryOffer == nil }
        }
        #expect(await purchases.freeMonth() == .unknown)
    }

    @Test func storeKitFailingOrKnowingNoPlansIsUnknownAndOpensNothing() async throws {
        let strangers = Purchases(productIDs: ["test_absent"])
        #expect(await strangers.freeMonth() == .unknown)
        await #expect(throws: Purchases.Failure.notSoldHere) {
            try await strangers.open(tag: tag, over: presenter)
        }
        try await store.setSimulatedError(.generic(.notAvailableInStorefront), forAPI: .loadProducts)
        await #expect(throws: Purchases.Failure.notSoldHere) { try await purchases.open(tag: tag, over: presenter) }
        let offline = StoreKitError.networkError(URLError(.notConnectedToInternet))
        try await store.setSimulatedError(.generic(offline), forAPI: .loadProducts)
        #expect(await purchases.freeMonth() == .unknown)
        await #expect(throws: Purchases.Failure.unavailable) { try await purchases.open(tag: tag, over: presenter) }
        #expect(presenter.presentedViewController == nil)
        try await store.setSimulatedError(nil, forAPI: .loadProducts)
    }

    /// StoreKit sets no limit, and the page shows nothing but that it waits.
    @Test func plansThatNeverLoadAreGivenUpAndTheNextTryOpens() async throws {
        let loader = Loader()
        let impatient = Purchases(productIDs: Self.ids, loadLimit: .milliseconds(300), load: loader.load)
        let (never, hold) = AsyncStream.makeStream(of: Void.self)
        loader.gate = { for await _ in never { return } }
        await #expect(throws: Purchases.Failure.offline) { try await impatient.open(tag: tag, over: presenter) }
        loader.gate = nil
        hold.finish()
        async let again = impatient.open(tag: tag, over: presenter)
        defer { takeAway() }
        try await until("it opens") { presenter.presentedViewController is PurchaseScreen }
        presenter.dismiss(animated: false)
        #expect(try await again == .cancelled)
    }

    private static func configuration(withoutOffers ids: [String]) throws -> URL {
        let file = try #require(Bundle(for: Loader.self).url(forResource: "Keel", withExtension: "storekit"))
        var json = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        var groups = try #require(json["subscriptionGroups"] as? [[String: Any]])
        var plans = try #require(groups[0]["subscriptions"] as? [[String: Any]])
        for index in plans.indices where ids.contains(plans[index]["productID"] as? String ?? "") {
            plans[index]["introductoryOffer"] = NSNull()
        }
        groups[0]["subscriptions"] = plans
        json["subscriptionGroups"] = groups
        let changed = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).storekit")
        try JSONSerialization.data(withJSONObject: json).write(to: changed)
        return changed
    }

    // MARK: Opening

    @Test(
        arguments: [
            "", " ", "1", "nil", "00000000-0000-4000-8000-00000000000", "00000000-0000-4000-8000-0000000000011",
            "00000000000040008000000000000001", "{00000000-0000-4000-8000-000000000001}",
            " 00000000-0000-4000-8000-000000000001", "0000000g-0000-4000-8000-000000000001",
        ]
    ) func aTagThatIsNotAUUIDIsRefusedBeforeStoreKitIsAsked(tag: String) async throws {
        await #expect(throws: Purchases.Failure.badTag) { try await purchases.open(tag: tag, over: presenter) }
        #expect(loader.calls == 0)
        #expect(presenter.presentedViewController == nil)
    }

    @Test func aSecondScreenCannotOpenWhileOneLoadsOrShows() async throws {
        let (gate, opened) = AsyncStream.makeStream(of: Void.self)
        loader.gate = { for await _ in gate { return } }
        async let first = purchases.open(tag: tag, over: presenter)
        defer { takeAway() }
        try await until("the plans are loading") { loader.calls == 1 }
        loader.gate = nil
        await expectBusy(over: presenter)
        opened.yield()
        opened.finish()
        try await until("the screen is up") { presenter.presentedViewController?.viewIfLoaded?.window != nil }
        let screen = try #require(presenter.presentedViewController as? PurchaseScreen)
        // Over another controller too, where UIKit itself would have let a second sheet up.
        for other in [presenter, screen] {
            await expectBusy(over: other)
        }
        #expect(loader.calls == 1)
        presenter.dismiss(animated: false)
        #expect(try await first == .cancelled)

        async let again = purchases.open(tag: tag, over: presenter)
        defer { takeAway() }
        try await until("it opens again") { presenter.presentedViewController is PurchaseScreen }
        presenter.dismiss(animated: false)
        #expect(try await again == .cancelled)
    }

    @Test func anotherSheetOnScreenIsBusyEvenIfItCameWhileThePlansLoaded() async throws {
        let sheet = UIViewController()
        loader.gate = { [presenter] in presenter.present(sheet, animated: false) }
        await expectBusy(over: presenter)
        #expect(loader.calls == 1)
        await expectBusy(over: presenter)
        #expect(loader.calls == 1)
        #expect(presenter.presentedViewController === sheet)
    }

    @Test func theScreenCannotBeSwipedAwayWhileAppleHasAPurchaseInHand() async throws {
        async let outcome = purchases.open(tag: tag, over: presenter)
        defer { takeAway() }
        try await until("the screen is up") { presenter.presentedViewController is PurchaseScreen }
        let screen = try #require(presenter.presentedViewController as? PurchaseScreen)
        #expect(!screen.isModalInPresentation)
        purchases.visit?.purchaseStarted()
        try await until("it is held") { screen.isModalInPresentation }
        purchases.visit?.purchaseEnded(.success(.userCancelled))
        try await until("it is let go") { !screen.isModalInPresentation }
        presenter.dismiss(animated: false)
        #expect(try await outcome == .cancelled)
    }

    // MARK: Restore

    @Test func restoreFindsARunningSubscriptionWhoeverBoughtIt() async throws {
        #expect(try await Purchases.restore().isEmpty)
        let bought = try await store.buyProduct(identifier: "test_yearly")
        await bought.finish()
        #expect(try await Purchases.restore() == [String(bought.id)])
        #expect(await purchases.running() == [String(bought.id)])
        try store.refundTransaction(identifier: UInt(bought.id))
        try await until("the refund arrives") { try await Purchases.restore().isEmpty }
        #expect(await purchases.running().isEmpty)
    }

    @Test func restoreTellsABackedOutSignInFromAFailure() async throws {
        let visit = try await visit()
        try await store.setSimulatedError(.generic(.userCancelled), forAPI: .appStoreSync)
        await #expect(throws: Purchases.Failure.cancelled) { try await Purchases.restore() }
        await visit.restore()
        #expect(visit.notice == nil)
        try await store.setSimulatedError(.generic(.networkError(URLError(.timedOut))), forAPI: .appStoreSync)
        await #expect(throws: Purchases.Failure.unavailable) { try await Purchases.restore() }
        await visit.restore()
        #expect(visit.notice == .restoreFailed)
        #expect(visit.outcome == nil)
        #expect(!visit.isWorking)
        try await store.setSimulatedError(nil, forAPI: .appStoreSync)
    }

    /// One of a restore's answers, held back until the test lets it go.
    @MainActor final class SlowRestore {
        private(set) var calls = 0
        private let (gate, opened) = AsyncStream.makeStream(of: Result<[String], Purchases.Failure>.self)
        func ask() async throws(Purchases.Failure) -> [String] {
            calls += 1
            for await answer in gate { return try answer.get() }
            return []
        }
        func answer(_ answer: Result<[String], Purchases.Failure>) { opened.yield(answer) }
    }

    /// Both can only be in hand together if the two taps all but meet, since each turns the other's button off. The
    /// restore answers first, while Apple's payment sheet is up.
    @Test(arguments: [Result<[String], Purchases.Failure>.success(["1"]), .success([]), .failure(.unavailable)])
    func aRestoreThatAnswersDuringAPurchaseEndsNothing(found: Result<[String], Purchases.Failure>) async throws {
        for pays in [true, false] {
            let slow = SlowRestore()
            let visit = try await visit(restore: slow.ask)
            var ends = 0
            visit.onOutcome = { ends += 1 }
            let restoring = Task { await visit.restore() }
            try await until("the restore is asked for") { slow.calls == 1 }
            #expect(visit.isWorking && visit.isRestoring)
            visit.purchaseStarted()
            slow.answer(found)
            await restoring.value
            #expect(visit.outcome == nil)
            #expect(visit.notice == nil)
            #expect(visit.isWorking)

            if pays {
                visit.purchaseEnded(.success(try await visit.plans[0].purchase(options: visit.options)))
                let bought = try #require(try await Self.one { await held().first })
                #expect(visit.outcome == .purchased(String(bought.id)))
                #expect(visit.notice == nil)
                #expect(ends == 1)
                continue
            }
            visit.purchaseEnded(.success(.userCancelled))
            switch found {
            case .success([]): #expect(visit.notice == .nothingToRestore)
            case .success(let ids): #expect(visit.outcome == .restored(ids))
            case .failure: #expect(visit.notice == .restoreFailed)
            }
            #expect(ends == (visit.outcome == nil ? 0 : 1))
        }
    }

    @Test func aPurchasePaidWhileARestoreStillRunsIsTheAnswer() async throws {
        let slow = SlowRestore()
        let visit = try await visit(restore: slow.ask)
        let restoring = Task { await visit.restore() }
        try await until("the restore is asked for") { slow.calls == 1 }
        try await buy(on: visit)
        #expect(visit.outcome == nil)
        slow.answer(.success(["1"]))
        await restoring.value
        let bought = try #require(try await Self.one { await held().first })
        #expect(visit.outcome == .purchased(String(bought.id)))
    }

    @Test func aRestoreDoesNotStartWhileAppleHasSomethingInHand() async throws {
        let slow = SlowRestore()
        let visit = try await visit(restore: slow.ask)
        slow.answer(.success(["1"]))
        visit.purchaseStarted()
        await visit.restore()
        #expect(slow.calls == 0)
        visit.purchaseEnded(.success(.userCancelled))
        #expect(!visit.isWorking)
    }

    /// A renewal, say, of what this user has already: the screen must not go from under Apple's payment sheet.
    @Test func aTransactionHeardDuringAPurchaseWaitsForItsEnd() async throws {
        let visit = try await visit()
        let other = try await store.buyProduct(identifier: "test_monthly", options: visit.options)
        visit.purchaseStarted()
        visit.heard(other)
        #expect(visit.outcome == nil)
        visit.purchaseEnded(.success(.userCancelled))
        #expect(visit.outcome == .purchased(String(other.id)))
    }

    @Test func aRestoreThatFindsNothingAsksAboutTheFreeMonthAgain() async throws {
        try await until("the earlier tests' months are forgotten") { await purchases.freeMonth() == .available }
        let visit = try await visit(freeMonth: .used)
        await visit.restore()
        #expect(visit.notice == .nothingToRestore)
        #expect(visit.freeMonth == .available)
    }

    /// The renewal's payment fails. The person taps Restore, and the server gets an id to ask Apple about, in the grace
    /// period and while Apple keeps trying the card after it. (Apple leaves the second out of what is running; Xcode's
    /// local store does not, so nothing is asserted about the ids there.)
    @Test(arguments: [true, false]) func aFailedRenewalIsHandedOverInGraceAndOncePaid(grace: Bool) async throws {
        store.shouldEnterBillingRetryOnRenewal = true
        store.billingGracePeriodIsEnabled = grace
        let bought = try await store.buyProduct(identifier: "test_monthly")
        try store.forceRenewalOfSubscription(productIdentifier: "test_monthly")
        let expected: Product.SubscriptionInfo.RenewalState = grace ? .inGracePeriod : .inBillingRetryPeriod
        let group = try #require(try await Product.products(for: Self.ids).first?.subscription?.subscriptionGroupID)
        func state() async throws -> Product.SubscriptionInfo.RenewalState? {
            try await Product.SubscriptionInfo.status(for: group).first?.state
        }
        try await until("the renewal fails") { try await state() == expected }
        if grace { #expect(try await Purchases.restore().count == 1) }
        #expect(await purchases.freeMonth() == .used)
        try await until("the first month is still held") {
            await purchases.unfinished().contains(String(bought.id))
        }

        let failed = try #require(store.allTransactions().first { $0.hasPurchaseIssue })
        try store.resolveIssueForTransaction(identifier: failed.identifier)
        try await until("the renewal is paid") { try await state() == .subscribed }
        #expect(try await Purchases.restore().count == 1)
    }

    // MARK: Words and links

    @Test func theLinksAreKeelsOwnTermsAndPrivacyPages() {
        #expect(PurchasePolicies.terms.absoluteString == "\(KeelAddress.fromBundle())terms")
        #expect(PurchasePolicies.privacy.absoluteString == "\(KeelAddress.fromBundle())privacy")
    }

    /// One message for every cause, so neither may name one as certain.
    @Test func aFailureSaysWhatToTryWhateverTheCause() {
        let again = "Try again in a moment. If it keeps failing, check your connection"
        let purchase = PurchaseText.Notice.purchaseFailed
        #expect(purchase.title == "The purchase didn\u{2019}t go through")
        #expect(purchase.body == "\(again) and that purchases are allowed on this iPhone.")
        let restore = PurchaseText.Notice.restoreFailed
        #expect(restore.title == "Your purchases couldn\u{2019}t be restored")
        #expect(restore.body == "\(again).")
    }

    @Test func theHeaderPromisesTheFreeMonthOnlyWhenItIsAvailable() {
        let what = "Keel keeps your spending, budgets and goals in one place, on your iPhone and on the web."
        let terms = "enews at the price shown unless you cancel before it renews."
        #expect(
            PurchaseText.header(.available) == "\(what) Your first month is free. After that it r\(terms)"
        )
        #expect(PurchaseText.header(.used) == "\(what) It r\(terms)")
        #expect(PurchaseText.header(.unknown) == "\(what) It r\(terms)")
    }
}
