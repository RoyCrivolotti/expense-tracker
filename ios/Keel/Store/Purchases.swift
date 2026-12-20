import StoreKit
import UIKit

/// The purchase, as the rest of the app sees it: the one place that talks to StoreKit.
///
/// Nothing here decides whether a person has access. Keel's server does, by asking Apple about a transaction, so all
/// that leaves this class is transaction ids, as the digits the server asks for. A transaction stays unfinished, on
/// Apple's own record and so across the app being killed, until `acknowledge` says the server has answered for it.
@MainActor
final class Purchases {
    static let shared = Purchases(productIDs: productIDsFromBundle())

    enum Outcome: Equatable {
        case purchased(String)
        /// Restore, tapped on the purchase screen, found these.
        case restored([String])
        /// Someone else has to approve it (Ask to Buy, a bank). The transaction arrives later, if it is approved.
        case awaitingApproval
        case cancelled
    }

    enum Failure: Error {
        /// The tag that ties a purchase to a Keel user is not a UUID. Apple would drop it without a word.
        case badTag
        /// The purchase screen, or another sheet, is already up.
        case busy
        /// Apple could not be reached, or has no such plans.
        case unavailable
        /// No unfinished transaction has that id.
        case notHeld
        /// The person backed out of Apple's own question.
        case cancelled
    }

    private let loadProducts: @MainActor () async throws -> [Product]
    private var listener: Task<Void, Never>?
    private var isOpen = false
    private(set) var visit: PurchaseVisit?

    init(
        productIDs: [String],
        load: @escaping @MainActor ([String]) async throws -> [Product] = { try await Product.products(for: $0) }
    ) {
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
                self?.visit?.heard(update.unsafePayloadValue)
            }
        }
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
        defer {
            isOpen = false
            visit = nil
        }
        guard let plans = try? await loadProducts(), !plans.isEmpty else { throw .unavailable }
        let visit = PurchaseVisit(tag: tag, plans: plans, freeMonth: await FreeMonth(of: plans))
        self.visit = visit
        return try await PurchaseScreen.show(visit, over: presenter)
    }

    /// Asks Apple again what this Apple account owns. It can show Apple's sign-in, so only a person's tap may call it.
    static func restore() async throws(Failure) -> [String] {
        do {
            try await AppStore.sync()
        } catch StoreKitError.userCancelled {
            throw .cancelled
        } catch {
            throw .unavailable
        }
        return await ids(Transaction.currentEntitlements)
    }

    /// What Apple has handed over and the server has not answered for.
    func unfinished() async -> [String] {
        await Self.ids(Transaction.unfinished)
    }

    /// The server's answer about this transaction is final, so Apple need not offer it again.
    func acknowledge(_ id: String) async throws(Failure) {
        for await held in Transaction.unfinished where held.unsafePayloadValue.keelID == id {
            await held.unsafePayloadValue.finish()
            return
        }
        throw .notHeld
    }

    func manage(in scene: UIWindowScene) async throws(Failure) {
        do {
            try await AppStore.showManageSubscriptions(in: scene)
        } catch {
            throw .unavailable
        }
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
