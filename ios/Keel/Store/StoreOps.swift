import UIKit

/// The purchase as the ops of the channel reach it, so a test can stand in for StoreKit. `Purchases` is the real one.
@MainActor
protocol StoreSeam: AnyObject {
    /// Whether this iPhone may buy at all: Screen Time or whoever manages the phone can forbid it.
    var mayBuy: Bool { get }
    /// The ids of the subscriptions this Apple account has running, as the phone knows them. Asks nobody anything.
    func running() async -> [String]
    func open(
        tag: String,
        over presenter: UIViewController
    ) async throws(Purchases.Failure) -> Purchases.Outcome
    /// Takes the purchase screen away, or keeps one that is still loading from opening. A purchase Apple has in hand is
    /// left to end first.
    func close()
    func restore() async throws(Purchases.Failure) -> [String]
    func unfinished() async -> [String]
    func acknowledge(_ id: String) async throws(Purchases.Failure)
    func manage(in scene: UIWindowScene) async throws(Purchases.Failure)
}

/// The store ops of the channel (docs/IOS-PURCHASE.md, "The page and the app"). They decide nothing about access and
/// believe nothing the page says: the one thing taken from it into a purchase is a tag, which is worth nothing without
/// Apple's own record of the purchase that carries it. What goes back is transaction ids, for the server to ask about.
@MainActor
final class StoreOps {
    private let store: any StoreSeam
    private let presenter: () -> UIViewController?
    private let personAsked: () -> Bool
    private(set) var isRunning = false
    /// The page that asked for what is running has gone.
    private var isOrphaned = false
    private var waitingForTheEnd: [CheckedContinuation<Void, Never>] = []

    /// How long a click speaks for an op. Between it and `openStore` the page asks the server for the tag, for which it
    /// allows 10 seconds (`STORE_TAG_MS`).
    static let clickWindow: TimeInterval = 15

    /// `personAsked` says whether a person, and not a script alone, is behind what the page asks for now.
    init(
        store: any StoreSeam,
        personAsked: @escaping () -> Bool,
        presenter: @escaping () -> UIViewController?
    ) {
        self.store = store
        self.personAsked = personAsked
        self.presenter = presenter
    }

    /// Another page has taken the place of the one that asked, or its process stopped: nobody is left to hear the end.
    /// What was bought meanwhile stays in `unfinished`.
    func pageLeft() {
        guard isRunning else { return }
        isOrphaned = true
        store.close()
    }

    func open(_ fields: [String: Any]) async throws(Channel.OpError) -> [String: Any] {
        try await alone { presenter async throws(Purchases.Failure) in
            guard let tag = fields["token"] as? String, UUID(uuidString: tag) != nil else { throw .badTag }
            // Apple sells an account one subscription at a time. On its screen this account could only change the plan of
            // the one it has, with this person's tag, though that one may be another Keel user's.
            let running = await store.running()
            guard running.isEmpty else { return Self.found("alreadySubscribed", running) }
            guard store.mayBuy else { throw .notAllowed }
            guard !isOrphaned else { throw .cancelled }
            switch try await store.open(tag: tag, over: presenter) {
            case .purchased(let id): return Self.found("purchased", [id])
            case .restored(let ids): return Self.found("restored", ids)
            case .awaitingApproval: return ["outcome": "awaitingApproval"]
            case .cancelled: return ["outcome": "cancelled"]
            case .failed(let why): return ["outcome": "failed", "why": why.rawValue]
            }
        }
    }

    func restore() async throws(Channel.OpError) -> [String: Any] {
        try await alone { _ async throws(Purchases.Failure) in
            let ids: [String]
            do throws(Purchases.Failure) { ids = try await store.restore() } catch {
                guard error == .cancelled else { throw error }
                return ["outcome": "cancelled"]
            }
            return ids.isEmpty ? ["outcome": "nothingToRestore"] : Self.found("restored", ids)
        }
    }

    func manage() async throws(Channel.OpError) -> [String: Any] {
        try await alone { presenter async throws(Purchases.Failure) in
            guard let scene = presenter.viewIfLoaded?.window?.windowScene else { throw .unavailable }
            try await store.manage(in: scene)
            return [:]
        }
    }

    /// What nobody has acknowledged. If a page left a purchase under way, this waits for its end: the page that took its
    /// place asks once as it starts, and would otherwise be told of nothing a moment before the person pays.
    func unfinished() async -> [String: Any] {
        while isOrphaned { await withCheckedContinuation { waitingForTheEnd.append($0) } }
        return Self.transactions(await store.unfinished())
    }

    func acknowledge(_ fields: [String: Any]) async throws(Channel.OpError) -> [String: Any] {
        do { try await store.acknowledge(fields["transactionId"] as? String ?? "") } catch { throw error.op }
        return [:]
    }

    /// Runs an op that puts something of Apple's on screen: one at a time, over nothing else, and only for a person.
    private func alone(
        _ op: (UIViewController) async throws(Purchases.Failure) -> [String: Any]
    ) async throws(Channel.OpError) -> [String: Any] {
        guard let presenter = presenter() else { throw Purchases.Failure.unavailable.op }
        guard !isRunning, presenter.presentedViewController == nil else { throw Purchases.Failure.busy.op }
        guard personAsked() else { throw Channel.OpError(error: "no-click") }
        // Taken before the first wait, so a second message cannot slip in.
        isRunning = true
        defer {
            isRunning = false
            isOrphaned = false
            waitingForTheEnd.forEach { $0.resume() }
            waitingForTheEnd = []
        }
        do { return try await op(presenter) } catch { throw error.op }
    }

    private static func found(
        _ outcome: String,
        _ ids: [String]
    ) -> [String: Any] {
        transactions(ids).merging(["outcome": outcome]) { kept, _ in kept }
    }

    private static func transactions(_ ids: [String]) -> [String: Any] {
        ["transactions": ids.map { ["transactionId": $0] }]
    }
}

private extension Purchases.Failure {
    var op: Channel.OpError { Channel.OpError(error: rawValue) }
}
