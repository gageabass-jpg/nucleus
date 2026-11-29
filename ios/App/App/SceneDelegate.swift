import UIKit
import Capacitor

/// The app's one window scene. Apps built with the iOS 27 SDK must use the
/// scene life cycle or they fail to launch, so the window that Main.storyboard
/// used to provide is made here instead (Capacitor 8.5+; this follows its
/// template, capacitorjs.com/docs/updating/8-5).
///
/// Once Info.plist has a scene manifest, iOS sends URL opens, universal links
/// and foreground/background changes here rather than to AppDelegate.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        let window = UIWindow(windowScene: windowScene)
        // MainViewController (WidgetBridge.swift), not a plain
        // CAPBridgeViewController: it registers the WidgetBridge plugin and
        // paints the launch ground behind the web view.
        window.rootViewController = MainViewController()
        window.backgroundColor = UIColor(named: "LaunchGround")
        self.window = window
        window.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        // Capacitor's WKWebView ships with rubber-band scrolling effectively
        // disabled. Re-enable bouncing here so the page rubber-bands at the
        // top and bottom like a native iOS scroll view. Done on every
        // become-active in case the webview gets recreated.
        DispatchQueue.main.async { [weak self] in
            guard let webView = (self?.window?.rootViewController as? CAPBridgeViewController)?.webView else { return }
            webView.scrollView.bounces = true
            webView.scrollView.alwaysBounceVertical = true
        }
    }
}
