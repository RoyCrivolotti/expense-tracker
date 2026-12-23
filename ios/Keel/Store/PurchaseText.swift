/// Every sentence of Keel's own on the purchase screen. The plans, their prices and the Subscribe button are Apple's.
enum PurchaseText {
    /// Says nothing of a free month: Keel gives that itself, before anyone subscribes, and Apple's is not set up.
    static let header =
        "Keel keeps your spending, budgets and goals in one place, on your iPhone and on the web. "
        + "It renews at the price shown unless you cancel before it renews."

    static let restore = "Restore Purchases"

    enum Notice {
        case purchaseFailed
        case restoreFailed
        case nothingToRestore
        /// The plans never opened, each for its reason. The app says which, since only it knows.
        case appStoreUnreachable
        case purchasesOff
        case notSoldHere
        case plansDidNotOpen

        /// What the person is told when the plans never opened, or nil when what happened says enough by itself: a
        /// cancel, or something already on screen.
        init?(plansDidNotOpen why: Purchases.Failure) {
            switch why {
            case .offline: self = .appStoreUnreachable
            case .notAllowed: self = .purchasesOff
            case .notSoldHere: self = .notSoldHere
            case .unavailable: self = .plansDidNotOpen
            case .badTag, .busy, .notHeld, .cancelled: return nil
            }
        }

        var title: String {
            switch self {
            case .purchaseFailed: "The purchase didn\u{2019}t go through"
            case .restoreFailed: "Your purchases couldn\u{2019}t be restored"
            case .nothingToRestore: "Nothing to restore"
            case .appStoreUnreachable: "Can\u{2019}t reach the App Store"
            case .purchasesOff: "Purchases are off on this iPhone"
            case .notSoldHere: "Keel isn\u{2019}t sold in your country"
            case .plansDidNotOpen: "The plans didn\u{2019}t open"
            }
        }

        var body: String {
            switch self {
            case .purchaseFailed:
                "Try again in a moment. If it keeps failing, check your connection and that purchases are allowed on this iPhone."
            case .restoreFailed: "Try again in a moment. If it keeps failing, check your connection."
            case .nothingToRestore: "This Apple account has no Keel subscription running."
            case .appStoreUnreachable: "Check your connection and try again."
            case .purchasesOff:
                "Screen Time, or whoever manages this iPhone, doesn\u{2019}t allow purchases. Once they\u{2019}re allowed, try again."
            case .notSoldHere: "Keel\u{2019}s plans aren\u{2019}t on sale in the country of your Apple account."
            case .plansDidNotOpen: "Try again in a moment."
            }
        }
    }
}
