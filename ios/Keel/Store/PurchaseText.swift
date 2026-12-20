/// Every sentence of Keel's own on the purchase screen. The plans, their prices and the Subscribe button are Apple's.
enum PurchaseText {
    static func header(_ freeMonth: FreeMonth) -> String {
        let what = "Keel keeps your spending, budgets and goals in one place, on your iPhone and on the web."
        let terms =
            switch freeMonth {
            case .available:
                "Your first month is free. After that it renews at the price shown unless you cancel before it renews."
            case .used, .unknown:
                "It renews at the price shown unless you cancel before it renews."
            }
        return "\(what) \(terms)"
    }

    static let restore = "Restore Purchases"

    enum Notice {
        case purchaseFailed
        case restoreFailed
        case nothingToRestore

        var title: String {
            switch self {
            case .purchaseFailed: "The purchase didn\u{2019}t go through"
            case .restoreFailed: "Your purchases couldn\u{2019}t be restored"
            case .nothingToRestore: "Nothing to restore"
            }
        }

        var body: String {
            switch self {
            case .purchaseFailed:
                "Try again in a moment. If it keeps failing, check your connection and that purchases are allowed on this iPhone."
            case .restoreFailed: "Try again in a moment. If it keeps failing, check your connection."
            case .nothingToRestore: "This Apple account has no Keel subscription running."
            }
        }
    }
}
