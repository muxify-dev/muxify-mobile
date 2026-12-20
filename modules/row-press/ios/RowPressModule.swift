import ExpoModulesCore
import ExpoUI
import SwiftUI

/// Adds two `@expo/ui` modifiers that give Home's drawn rows the press of a
/// system List row: the row goes grey while a finger is on it.
///
/// - `rowPressButton` goes on the row's Button. Its style draws the label as
///   it is, as `.plain` does, and tells the views above it when it is pressed.
/// - `rowPressSurface` goes on the row's surface. It fills the surface with
///   the grey of a pressed table cell (`systemGray4`) while a Button in it is
///   pressed, with the corners that the surface has.
///
/// The Button cannot draw the grey itself: the row's padding and its rounded
/// corners belong to the surface around it.
public class RowPressModule: Module {
  public func definition() -> ModuleDefinition {
    Name("RowPress")
    OnCreate {
      ViewModifierRegistry.register("rowPressButton") { _, _, _ in
        RowPressButtonModifier()
      }
      ViewModifierRegistry.register("rowPressSurface") { params, _, _ in
        RowPressSurfaceModifier(
          top: CGFloat((params["top"] as? Double) ?? 0),
          bottom: CGFloat((params["bottom"] as? Double) ?? 0)
        )
      }
    }
    OnDestroy {
      ViewModifierRegistry.unregister("rowPressButton")
      ViewModifierRegistry.unregister("rowPressSurface")
    }
  }
}

/// True while a Button with `rowPressButton` under the view is pressed.
struct RowPressedKey: PreferenceKey {
  static let defaultValue = false
  static func reduce(value: inout Bool, nextValue: () -> Bool) {
    value = value || nextValue()
  }
}

struct RowPressButtonStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .foregroundStyle(.primary)
      .preference(key: RowPressedKey.self, value: configuration.isPressed)
  }
}

struct RowPressButtonModifier: ViewModifier {
  func body(content: Content) -> some View {
    content.buttonStyle(RowPressButtonStyle())
  }
}

struct RowPressSurfaceModifier: ViewModifier {
  let top: CGFloat
  let bottom: CGFloat

  func body(content: Content) -> some View {
    content.backgroundPreferenceValue(RowPressedKey.self) { pressed in
      UnevenRoundedRectangle(
        topLeadingRadius: top,
        bottomLeadingRadius: bottom,
        bottomTrailingRadius: bottom,
        topTrailingRadius: top
      )
      .fill(Color(uiColor: .systemGray4))
      .opacity(pressed ? 1 : 0)
    }
  }
}
