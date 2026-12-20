import StoreKit
import SwiftUI

/// Apple's own subscription view under a header of Keel's. Apple draws the plans, their prices in the buyer's currency
/// and the button; the header says the rest in words, since Apple does not promise to.
struct PurchaseView: View {
    @Bindable var visit: PurchaseVisit
    let close: () -> Void

    var body: some View {
        NavigationStack {
            SubscriptionStoreView(subscriptions: visit.plans) {
                PurchaseHeader(freeMonth: visit.freeMonth)
            }
            .storeButton(.visible, for: .policies)
            // Apple's own Restore button says nothing to the app about what it found, and the server has to hear.
            .storeButton(.hidden, for: .cancellation, .restorePurchases)
            .subscriptionStorePolicyDestination(url: PurchasePolicies.terms, for: .termsOfService)
            .subscriptionStorePolicyDestination(url: PurchasePolicies.privacy, for: .privacyPolicy)
            .subscriptionStorePolicyForegroundStyle(Color("Text"), .secondary)
            .inAppPurchaseOptions { _ in visit.options }
            .onInAppPurchaseStart { _ in visit.purchaseStarted() }
            .onInAppPurchaseCompletion { _, result in visit.purchaseEnded(result) }
            .disabled(visit.isRestoring)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close, action: close).disabled(visit.isWorking)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                Button(PurchaseText.restore) { Task { await visit.restore() } }
                    .disabled(visit.isWorking)
                    .tint(Color("Text"))
                    // At the largest text sizes the plans scroll under it: it stays on one line, on a bar of its own.
                    .dynamicTypeSize(...DynamicTypeSize.accessibility2)
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity)
                    .background(.bar)
            }
            .alert(
                visit.notice?.title ?? "",
                isPresented: Binding(get: { visit.notice != nil }, set: { if !$0 { visit.notice = nil } }),
                presenting: visit.notice,
                actions: { _ in Button("OK") {} },
                message: { Text($0.body) }
            )
        }
        .tint(Color("Brand"))
    }
}

struct PurchaseHeader: View {
    let freeMonth: FreeMonth

    var body: some View {
        VStack(spacing: 16) {
            ZStack {
                Image("Egg").resizable().foregroundStyle(Color("Brand"))
                Image("Nest").resizable().foregroundStyle(Color("Text"))
            }
            .frame(width: 88, height: 88)
            .accessibilityHidden(true)
            Text(PurchaseText.header(freeMonth))
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding()
    }
}

enum PurchasePolicies {
    /// Keel's own, beside Apple's standard licence, which applies to every app that gives Apple no other.
    static var terms: URL { KeelAddress.fromBundle().appending(path: "terms") }
    static var privacy: URL { KeelAddress.fromBundle().appending(path: "privacy") }
}

/// Holds the purchase screen and answers when it has gone, whichever way it went.
final class PurchaseScreen: UIHostingController<PurchaseView> {
    private let visit: PurchaseVisit
    private var gone: CheckedContinuation<Purchases.Outcome, Never>?

    static func show(
        _ visit: PurchaseVisit,
        over presenter: UIViewController
    ) async throws(Purchases.Failure) -> Purchases.Outcome {
        let screen = PurchaseScreen(visit)
        presenter.present(screen, animated: true)
        // UIKit only logs when it cannot present, as when another sheet went up while the plans loaded.
        guard screen.presentingViewController != nil else { throw .busy }
        return await withCheckedContinuation { screen.gone = $0 }
    }

    private init(_ visit: PurchaseVisit) {
        self.visit = visit
        var close = {}
        super.init(rootView: PurchaseView(visit: visit) { close() })
        close = { [weak self] in Task { await self?.leave() } }
        visit.onOutcome = close
    }

    /// Once the screen and any question on it have settled: a purchase can arrive while either is half way in, and
    /// UIKit stops the app if the screen is taken away then. One can also arrive during a swipe, which may end with the
    /// screen back up.
    private func leave() async {
        while isBeingPresented || isBeingDismissed || presentedViewController != nil {
            if let question = presentedViewController, !question.isBeingPresented, !question.isBeingDismissed {
                dismiss(animated: true)
            }
            try? await Task.sleep(for: .milliseconds(50))
        }
        presentingViewController?.dismiss(animated: true)
    }

    required init?(coder: NSCoder) { fatalError("Not used from a storyboard") }

    /// Runs again whenever what it reads from the visit changes.
    override func updateProperties() {
        super.updateProperties()
        isModalInPresentation = visit.isWorking
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        guard isBeingDismissed else { return }
        gone?.resume(returning: visit.outcome ?? visit.failure.map { .failed($0) } ?? .cancelled)
        gone = nil
    }
}
