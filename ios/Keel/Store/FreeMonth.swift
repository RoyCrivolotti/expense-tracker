import StoreKit

/// Whether this Apple account can still have the free month. Only the app can ask Apple, and the answer is never kept:
/// the month can be used up elsewhere between two looks.
enum FreeMonth: String {
    case available
    case used
    /// Apple did not say, or the plans have no free month to give.
    case unknown

    /// What Apple says about one plan. `isEligible` alone proves nothing: Apple answers true for a plan that has no
    /// introductory offer at all.
    struct Terms {
        let isEligible: Bool
        let hasFreeMonth: Bool
    }

    /// `available` promises the month on the whole screen, so every plan on it has to give one.
    init(_ plans: [Terms]) {
        if plans.isEmpty || plans.contains(where: { !$0.hasFreeMonth }) {
            self = .unknown
        } else {
            self = plans.allSatisfy(\.isEligible) ? .available : .used
        }
    }

    init(of plans: [Product]) async {
        var terms: [Terms] = []
        for plan in plans {
            guard let subscription = plan.subscription else { continue }
            terms.append(
                Terms(
                    isEligible: await subscription.isEligibleForIntroOffer,
                    hasFreeMonth: subscription.introductoryOffer?.isFreeMonth ?? false
                )
            )
        }
        self.init(terms)
    }
}

private extension Product.SubscriptionOffer {
    /// The screen says "Your first month is free", so a paid first month or a free week is not one.
    var isFreeMonth: Bool {
        paymentMode == .freeTrial && period.unit == .month && period.value * periodCount == 1
    }
}
