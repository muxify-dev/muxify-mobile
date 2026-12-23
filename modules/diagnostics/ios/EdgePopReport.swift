import UIKit

/// Tells `e2e/back-swipe.sh` whether each Pane Swipe waits for the Back Swipe.
///
/// No synthetic drag starts UIKit's edge pop (ADR 0080), so a suite cannot
/// drag at the edge and see it go back. It reads the wiring instead. Each
/// native layer with a sideways drag names its recognizer `waitName`, and the
/// patched stack makes each recognizer with that name wait for its edge pop
/// (ADR 0102). For each named, enabled recognizer on screen this asks the edge
/// pop of each navigation controller above it the same question UIKit asks,
/// and writes one line: `<view type> in <id> waits`, or `races` when no edge
/// pop makes it wait. `<id>` is the nearest accessibility id at or above the
/// recognizer's view, or `-`.
enum EdgePopReport {
  static let waitName = "muxify.waitsForEdgePop"

  static func lines(in windows: [UIWindow]) -> String {
    var lines = Set<String>()
    for window in windows where !window.isHidden { collect(in: window, into: &lines) }
    return lines.sorted().map { "\($0)\n" }.joined()
  }

  private static func collect(in view: UIView, into lines: inout Set<String>) {
    for recognizer in view.gestureRecognizers ?? [] where recognizer.name == waitName && recognizer.isEnabled {
      lines.insert("\(type(of: view)) in \(id(of: view)) \(waits(recognizer, on: view) ? "waits" : "races")")
    }
    for subview in view.subviews where !subview.isHidden { collect(in: subview, into: &lines) }
  }

  private static func waits(_ recognizer: UIGestureRecognizer, on view: UIView) -> Bool {
    var each: UIView? = view
    while let at = each {
      if let navigation = at.next as? UINavigationController, let pop = navigation.interactivePopGestureRecognizer,
         pop.delegate?.gestureRecognizer?(pop, shouldBeRequiredToFailBy: recognizer) == true {
        return true
      }
      each = at.superview
    }
    return false
  }

  private static func id(of view: UIView) -> String {
    var each: UIView? = view
    while let at = each {
      if let id = at.accessibilityIdentifier, !id.isEmpty { return id }
      each = at.superview
    }
    return "-"
  }
}
