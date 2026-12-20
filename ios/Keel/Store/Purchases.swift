import StoreKit
import UIKit

/// The purchase, as the rest of the app sees it: the one place that talks to StoreKit.
///
/// Nothing here decides whether a person has access. Keel's server does, by asking Apple about a transaction, so all
/// that leaves this class is transaction ids, as the digits the server asks for. A transaction stays unfinished, on
/// Apple's own record and so across the app being killed, until `acknowledge` says the server has answered for it.
@MainActor
final class Purchases: StoreSeam {
    static let shared = Purchases(productIDs: productIDsFromBundle())

    enum Outcome: Equatable {
        case purchased(String)
        /// Restore, tapped on the purchase screen, found these.
        case restored([String])
        /// Someone else has to approve it (Ask to Buy, a bank). The transaction arrives later, if it is approved.
        case awaitingApproval
        case cancelled
        /// The person closed the screen after a purchase on it failed, which the screen has told them.
        case failed(Failure)
    }

    /// The raw values are the words the page gets.
    enum Failure: String, Error {
        /// The tag that ties a purchase to a Keel user is not a UUID. Apple would drop it without a word.
        case badTag = "bad-tag"
        /// The purchase screen, or another sheet, is already up.
        case busy
        /// Apple could not be reached, or took too long.
        case offline
        /// This iPhone may not buy.
        case notAllowed = "not-allowed"
        /// Apple sells none of the plans in this Apple account's country.
        case notSoldHere = "not-sold-here"
        /// Anything else Apple answered.
        case unavailable = "failed"
        /// No unfinished transaction has that id.
        case notHeld = "not-held"
        /// The person backed out of Apple's own question.
        case cancelled

        init(_ error: any Error) {
            switch error {
            case StoreKitError.userCancelled: self = .cancelled
            case StoreKitError.networkError, is URLError: self = .offline
            case StoreKitError.notAvailableInStorefront: self = .notSoldHere
            case Product.PurchaseError.purchaseNotAllowed: self = .notAllowed
            default: self = .unavailable
            }
        }
    }

    /// For Apple to say what the plans are. StoreKit has no limit of its own, and nothing is on screen yet.
    static let loadLimit: Duration = .seconds(20)

    private typealias Loaded = (plans: [Product], freeMonth: FreeMonth)
    private let loadProducts: @MainActor () async throws -> [Product]
    private let loadLimit: Duration
    private var loading: FirstAnswer<Loaded>?
    private var listener: Task<Void, Never>?
    private var isOpen = false
    /// Whether `close` was called on the screen that is opening.
    private var isClosed = false
    /// What this process was handed and the server has not answered for. Apple's own list of these can drop one within
    /// the minute and have it back only when the app starts again.
    private(set) var handed: [String: Transaction] = [:]
    private(set) var visit: PurchaseVisit?

    init(
        productIDs: [String],
        loadLimit: Duration = Purchases.loadLimit,
        load: @escaping @MainActor ([String]) async throws -> [Product] = { try await Product.products(for: $0) }
    ) {
        self.loadLimit = loadLimit
        loadProducts = {
            let products = try await load(productIDs)
            // In the order of the setting: Apple answers in any order.
            return productIDs.compactMap { id in products.first { $0.id == id } }
        }
    }

    /// Hears of transactions from outside the purchase screen: an approved Ask to Buy, a purchase finished in Settings
    /// after an interruption, a renewal. Apple sends them once to whoever is listening, so it starts with the app. It
    /// finishes none of them; they wait in `unfinished`.
    func listen() {
        guard listener == nil else { return }
        listener = Task { [weak self] in
            for await update in Transaction.updates {
                self?.heard(update.unsafePayloadValue)
            }
        }
    }

    private func heard(_ transaction: Transaction) {
        handed[transaction.keelID] = transaction
        visit?.heard(transaction)
    }

    var mayBuy: Bool { AppStore.canMakePayments }

    func running() async -> [String] {
        await Self.ids(Transaction.currentEntitlements)
    }

    func freeMonth() async -> FreeMonth {
        guard let plans = try? await loadProducts() else { return .unknown }
        return await FreeMonth(of: plans)
    }

    /// Shows the purchase screen and answers once it has gone.
    func open(
        tag: String,
        over presenter: UIViewController
    ) async throws(Failure) -> Outcome {
        guard let tag = UUID(uuidString: tag) else { throw .badTag }
        // Taken before the first wait, so a second call cannot slip in while the plans load.
        guard !isOpen, presenter.presentedViewController == nil else { throw .busy }
        isOpen = true
        isClosed = false
        defer {
            isOpen = false
            visit = nil
        }
        let loaded = try await loadPlans()
        guard !isClosed else { throw .cancelled }
        guard !loaded.plans.isEmpty else { throw .notSoldHere }
        let visit = PurchaseVisit(tag: tag, plans: loaded.plans, freeMonth: loaded.freeMonth)
        visit.onPurchase = { [weak self] in self?.handed[$0.keelID] = $0 }
        self.visit = visit
        return try await PurchaseScreen.show(visit, over: presenter)
    }

    private func loadPlans() async throws(Failure) -> Loaded {
        let first = FirstAnswer<Loaded>()
        loading = first
        defer { loading = nil }
        let asking = Task {
            do {
                let plans = try await loadProducts()
                first.give(.success((plans, await FreeMonth(of: plans))))
            } catch { first.give(.failure(Failure(error))) }
        }
        let limit = Task {
            try await Task.sleep(for: loadLimit)
            first.give(.failure(.offline))
        }
        defer {
            asking.cancel()
            limit.cancel()
        }
        return try await first.value()
    }

    func close() {
        guard isOpen else { return }
        isClosed = true
        loading?.give(.failure(.cancelled))
        visit?.leave()
    }

    /// Asks Apple again what this Apple account owns. It can show Apple's sign-in, so only a person's tap may call it.
    static func restore() async throws(Failure) -> [String] {
        do { try await AppStore.sync() } catch { throw Failure(error) }
        return await ids(Transaction.currentEntitlements)
    }

    func restore() async throws(Failure) -> [String] {
        try await Self.restore()
    }

    /// What Apple has handed over and the server has not answered for.
    func unfinished() async -> [String] {
        let listed = await Self.ids(Transaction.unfinished)
        return listed + handed.keys.filter { !listed.contains($0) }.sorted()
    }

    /// The server's answer about this transaction is final, so Apple need not offer it again.
    func acknowledge(_ id: String) async throws(Failure) {
        if let transaction = handed.removeValue(forKey: id) { return await transaction.finish() }
        for await held in Transaction.unfinished where held.unsafePayloadValue.keelID == id {
            await held.unsafePayloadValue.finish()
            return
        }
        throw .notHeld
    }

    func manage(in scene: UIWindowScene) async throws(Failure) {
        do { try await AppStore.showManageSubscriptions(in: scene) } catch { throw Failure(error) }
    }

    private static func ids(_ transactions: Transaction.Transactions) async -> [String] {
        var ids: [String] = []
        for await transaction in transactions { ids.append(transaction.unsafePayloadValue.keelID) }
        return ids
    }

    private static func productIDsFromBundle(_ bundle: Bundle = .main) -> [String] {
        let setting = bundle.object(forInfoDictionaryKey: "KeelProductIDs") as? String ?? ""
        return setting.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }
}

extension Transaction {
    /// Read without StoreKit's own check of the signature (`unsafePayloadValue`): the app grants nothing on it, the
    /// server asks Apple, and a phone whose check fails must not lose a purchase that was paid for.
    var keelID: String { String(id) }
}

/// The first of several answers to one question, whoever gives it. The ones after it are dropped.
@MainActor
private final class FirstAnswer<Value> {
    private var answer: Result<Value, Purchases.Failure>?
    private var waiting: CheckedContinuation<Void, Never>?

    func give(_ answer: Result<Value, Purchases.Failure>) {
        guard self.answer == nil else { return }
        self.answer = answer
        waiting?.resume()
        waiting = nil
    }

    func value() async throws(Purchases.Failure) -> Value {
        if answer == nil { await withCheckedContinuation { waiting = $0 } }
        return try answer!.get()
    }
}
