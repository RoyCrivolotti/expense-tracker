import Foundation

/// The two decisions about addresses in a sign-in: which one the sheet may open, and what the one it came back to says.
///
/// Both compare the address as it is written, never as a parser reads it, so there is no reading of an odd one (a user
/// name, a port, capitals, a dot after the host, a letter that only looks like another) to get wrong.
struct SignInAddresses {
    /// Where the server ends a sign-in of the app (`functions/_shared/auth/iosApp.ts`). The sheet closes there.
    enum Return: Equatable {
        case https(host: String, path: String)
        #if DEBUG
            case scheme(String, path: String)
        #endif

        var address: String {
            switch self {
            case .https(let host, let path): "https://\(host)\(path)"
            #if DEBUG
                case .scheme(let scheme, let path): "\(scheme):\(path)"
            #endif
            }
        }
    }

    enum Answer: Equatable {
        /// The one-time code the page redeems, with a secret the app never sees.
        case handover(String)
        /// The server's word for why there is none.
        case refused(String)
    }

    private static let providers = ["https://accounts.google.com/", "https://appleid.apple.com/"]

    let `return`: Return
    #if DEBUG
        /// Built for a Keel on this Mac. No domain there can name an app, so the server answers with a scheme, and a
        /// page stands in for Apple and Google. A release build has neither.
        private let isLocal: Bool
    #endif

    init(keel: URL) {
        let host = keel.host?.lowercased() ?? ""
        #if DEBUG
            isLocal = ["localhost", "127.0.0.1"].contains(host)
            if isLocal {
                `return` = .scheme("keel-dev", path: "/signed-in")
                return
            }
        #endif
        `return` = .https(host: host, path: "/api/auth/ios/return")
    }

    /// The address to open, or nil for one that is not a page of exactly Apple's or Google's sign-in host.
    func opens(_ address: String) -> URL? {
        guard isProvider(address) else { return nil }
        // Without its help for characters an address cannot hold: one that has any is refused, not mended.
        return URL(string: address, encodingInvalidCharacters: false)
    }

    private func isProvider(_ address: String) -> Bool {
        if Self.providers.contains(where: { address.utf8.starts(with: $0.utf8) }) { return true }
        #if DEBUG
            return isLocal && isStandIn(address)
        #else
            return false
        #endif
    }

    #if DEBUG
        /// `scripts/offlineStart/signIn.mjs` serves the stand-in on a port that is free that day.
        private func isStandIn(_ address: String) -> Bool {
            guard let port = URLComponents(string: address)?.port else { return false }
            return address.utf8.starts(with: "http://127.0.0.1:\(port)/".utf8)
        }
    #endif

    /// What the server said in the address the sheet came back to, or nil when it is not such an address to the letter.
    func reads(_ returned: URL) -> Answer? {
        // A browser carries the fragment of the page before over a redirect that names none, so a provider's could be
        // on it. It says nothing here.
        let address = returned.absoluteString.prefix { $0 != "#" }
        let parts = address.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2, parts[0].utf8.elementsEqual(`return`.address.utf8) else { return nil }
        let field = parts[1].split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
        guard field.count == 2 else { return nil }
        let value = String(field[1])
        switch field[0] {
        case "h" where value.utf8.count == 43 && value.utf8.allSatisfy(Self.isBase64URL):
            return .handover(value)
        case "error" where (1...40).contains(value.utf8.count) && value.utf8.allSatisfy(Self.isInWord):
            return .refused(value)
        default:
            return nil
        }
    }

    private static func isBase64URL(_ byte: UInt8) -> Bool {
        switch byte {
        case UInt8(ascii: "A")...UInt8(ascii: "Z"), UInt8(ascii: "a")...UInt8(ascii: "z"),
            UInt8(ascii: "0")...UInt8(ascii: "9"), UInt8(ascii: "-"), UInt8(ascii: "_"):
            true
        default: false
        }
    }

    /// The words are the server's to choose, so any of their shape passes: the page shows only lines of its own.
    private static func isInWord(_ byte: UInt8) -> Bool {
        (UInt8(ascii: "a")...UInt8(ascii: "z")).contains(byte) || byte == UInt8(ascii: "-")
    }
}
