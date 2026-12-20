import UIKit

// iOS 27 stops an app built with its SDK at launch unless it uses scenes, so the window belongs to `SceneDelegate`
// (named in Info.plist under UIApplicationSceneManifest), not to the app delegate.
@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        Purchases.shared.listen()
        return true
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = ShellViewController(address: KeelAddress.fromBundle())
        #if DEBUG
            StoreBench.show(in: window)
        #endif
        window.makeKeyAndVisible()
        self.window = window
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        (window?.rootViewController as? ShellViewController)?.retryIfUnreachable()
    }
}

enum KeelAddress {
    /// The address set by `KEEL_ADDRESS` in `ios/Keel.xcconfig`, which the build writes into Info.plist.
    static func fromBundle(_ bundle: Bundle = .main) -> URL {
        guard
            let text = bundle.object(forInfoDictionaryKey: "KeelAddress") as? String,
            let url = URL(string: text), url.host != nil
        else {
            fatalError("KeelAddress in Info.plist is not an address. Set KEEL_ADDRESS in ios/Keel.xcconfig.")
        }
        return url
    }
}
