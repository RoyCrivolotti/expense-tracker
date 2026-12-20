import Observation
import StoreKit

/// One showing of the purchase screen: what is on it, what happens on it, and how it ends.
@MainActor
@Observable
final class PurchaseVisit {
    let plans: [Product]
    private(set) var freeMonth: FreeMonth
    private var isBuying = false
    /// Apple's plans are off meanwhile, so that no purchase starts under it.
    private(set) var isRestoring = false
    /// While Apple has a purchase or a restore in hand the screen cannot be closed, or its result would have nobody to
    /// go to.
    var isWorking: Bool { isBuying || isRestoring }
    var notice: PurchaseText.Notice?
    private(set) var outcome: Purchases.Outcome?
    /// Why the last purchase tried on the screen failed, for whoever asks once the person has closed it.
    private(set) var failure: Purchases.Failure?

    /// Takes the screen away once there is an outcome.
    @ObservationIgnored var onOutcome: () -> Void = {}
    /// Told of every transaction bought here, before the visit ends with it.
    @ObservationIgnored var onPurchase: (Transaction) -> Void = { _ in }
    @ObservationIgnored private let tag: UUID
    @ObservationIgnored private let askApple: RestoreCall
    /// What came in while Apple still had something in hand. It waits here: ending the visit then would take the screen
    /// from under Apple's payment sheet, and the payment after it would have nobody to go to.
    @ObservationIgnored private var waiting: (outcome: Purchases.Outcome?, notice: PurchaseText.Notice?)

    typealias RestoreCall = @MainActor () async throws(Purchases.Failure) -> [String]

    init(
        tag: UUID,
        plans: [Product],
        freeMonth: FreeMonth,
        restore: @escaping RestoreCall = Purchases.restore
    ) {
        self.tag = tag
        askApple = restore
        self.plans = plans
        self.freeMonth = freeMonth
    }

    /// Put on every purchase. Apple returns it with the transaction, which is how the server knows whose it is.
    var options: Set<Product.PurchaseOption> { [.appAccountToken(tag)] }

    func purchaseStarted() {
        failure = nil
        isBuying = true
    }

    func purchaseEnded(_ result: Result<Product.PurchaseResult, any Error>) {
        isBuying = false
        switch result {
        case .success(.success(let transaction)):
            onPurchase(transaction.unsafePayloadValue)
            // Ahead of anything that came in meanwhile: it is what the person just paid for.
            waiting.outcome = .purchased(transaction.unsafePayloadValue.keelID)
            settle()
        case .success(.pending):
            end(.awaitingApproval)
        case .success(.userCancelled), .failure(StoreKitError.userCancelled):
            // Back on the screen, where the other plan is still an option.
            settle()
        case .success:
            failed(.unavailable)
        case .failure(let error):
            failed(Purchases.Failure(error))
        }
    }

    /// A transaction that arrived by another road while the screen was up, such as a purchase completed in Settings.
    /// Only one made from this screen's user and still good ends the visit: a refund arrives the same way.
    func heard(_ transaction: Transaction) {
        let isGood = transaction.revocationDate == nil && (transaction.expirationDate ?? .distantPast) > Date()
        guard transaction.appAccountToken == tag, isGood else { return }
        end(.purchased(transaction.keelID))
    }

    func restore() async {
        guard !isWorking else { return }
        isRestoring = true
        let answer: Result<[String], Purchases.Failure>
        do { answer = .success(try await askApple()) } catch { answer = .failure(error) }
        // Apple may have signed in another account, or found a free month already spent.
        if case .success([]) = answer { freeMonth = await FreeMonth(of: plans) }
        isRestoring = false
        switch answer {
        case .success([]): ask(.nothingToRestore)
        case .success(let found): end(.restored(found))
        case .failure(.cancelled): settle()
        case .failure: ask(.restoreFailed)
        }
    }

    /// Whoever opened the screen has gone, so it goes too, once Apple has nothing in hand.
    func leave() {
        end(.cancelled)
    }

    private func failed(_ why: Purchases.Failure) {
        failure = why
        ask(.purchaseFailed)
    }

    private func ask(_ notice: PurchaseText.Notice) {
        waiting.notice = notice
        settle()
    }

    /// The first to end the visit does.
    private func end(_ outcome: Purchases.Outcome) {
        waiting.outcome = waiting.outcome ?? outcome
        settle()
    }

    /// Acts on what is waiting, once Apple has nothing in hand. Not once the visit has ended: an alert put up on a
    /// screen that is leaving makes UIKit stop the app.
    private func settle() {
        guard !isWorking, outcome == nil else { return }
        if let ending = waiting.outcome {
            notice = nil
            outcome = ending
            onOutcome()
        } else if let question = waiting.notice {
            notice = question
            waiting.notice = nil
        }
    }
}
