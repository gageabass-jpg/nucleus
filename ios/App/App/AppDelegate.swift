import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    // Unused since the move to the scene life cycle (SceneDelegate owns the
    // window), but UIApplicationDelegate lookups of `window` still expect it.
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        return true
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate.
    }

    // The app has a scene manifest (Info.plist), so iOS no longer calls the
    // foreground/background methods or application(_:open:options:) and
    // application(_:continue:restorationHandler:) here. Their work lives in
    // SceneDelegate. Remote-notification callbacks still arrive on this class.

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
