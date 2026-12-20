import ExpoModulesCore
import ExpoUI
import SwiftUI

/// Adds `safeAreaPadding` to the `@expo/ui` modifiers, as `safeAreaPadding`.
///
/// A SwiftUI Host that React Native moves keeps the top inset it had before,
/// so Home's Hosts ignore the safe area that UIKit gives them and take the
/// bar's height from React Native through this modifier. A scroll view that
/// has it insets its content by that height, aligns a programmatic scroll
/// below it, and still draws its rows under the bar.
public class SafeAreaPaddingModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SafeAreaPadding")
    OnCreate {
      ViewModifierRegistry.register("safeAreaPadding") { params, _, _ in
        SafeAreaPaddingModifier(top: CGFloat((params["top"] as? Double) ?? 0))
      }
    }
    OnDestroy {
      ViewModifierRegistry.unregister("safeAreaPadding")
    }
  }
}

struct SafeAreaPaddingModifier: ViewModifier {
  let top: CGFloat

  func body(content: Content) -> some View {
    if #available(iOS 17.0, *) {
      content.safeAreaPadding(.top, top)
    } else {
      content
    }
  }
}
