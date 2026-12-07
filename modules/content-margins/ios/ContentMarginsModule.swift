import ExpoModulesCore
import ExpoUI
import SwiftUI

/// Top space of a List or Form's scrolling content, so its first row starts
/// below a Banner and the rest scroll under it. Expo UI has no such modifier.
struct ContentMarginsModifier: ViewModifier, Record {
  @Field var top: CGFloat = 0

  func body(content: Content) -> some View {
    if #available(iOS 17.0, *) {
      content.contentMargins(.top, top, for: .scrollContent)
    } else {
      content
    }
  }
}

public class ContentMarginsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ContentMargins")

    OnCreate {
      ViewModifierRegistry.register("contentMargins") { params, appContext, _ in
        return try ContentMarginsModifier(from: params, appContext: appContext)
      }
    }

    OnDestroy {
      ViewModifierRegistry.unregister("contentMargins")
    }
  }
}
