import UIKit

// Where the native features that are not built yet will connect. Each is a stand-in that does the least harmful thing.
// Every one that takes messages from the page adds a handler to the web view's `userContentController` and answers only
// what `Routing.acceptsMessage` accepts: Keel's own address, in the main frame. A frame from anywhere else can see the
// handlers' names and post to them. None of them logs an address, which can carry a sign-in code in its query.

/// Signing in. Keel's address sits behind Cloudflare Access, which answers an expired session by sending the web view
/// to its own page (`Route.signIn`, recognised by `Routing.signInDomain`). Google refuses to sign anyone in inside an
/// app's web view, so that page is to open in the system sign-in sheet (`ASWebAuthenticationSession`), whose callback
/// carries a one-time code for the web view to exchange at Keel's own address for its session; the sheet's callback is
/// accepted only on the app's own scheme or universal link. Until then the page opens in Safari, whose session the app
/// does not share: a person can sign in there but the app stays signed out.
protocol SignInSeam {
    @MainActor func signIn(at url: URL, from controller: UIViewController)
}

struct SignInInSafari: SignInSeam {
    func signIn(
        at url: URL,
        from controller: UIViewController
    ) {
        UIApplication.shared.open(url)
    }
}

// Notifications and the number on the icon: the web view has no web push and no `navigator.setAppBadge`, so both
// will come from Apple's push service and `UNUserNotificationCenter`, with a handler for the page to report the
// number. Nothing is registered today.

// The purchase: StoreKit, reached from the page through a handler in the same way. Nothing is registered today.
