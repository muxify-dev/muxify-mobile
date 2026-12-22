import ExpoModulesCore
import UIKit

public class GripTouchModule: Module {
  public func definition() -> ModuleDefinition {
    Name("GripTouch")
    View(GripTouchView.self) {
      Events("onGripTouch")
      Prop("enabled") { (view: GripTouchView, enabled: Bool) in
        view.enabled = enabled
      }
      Prop("holdMs") { (view: GripTouchView, holdMs: Double) in
        view.recognizer.hold = holdMs / 1000
      }
      Prop("slop") { (view: GripTouchView, slop: Double) in
        view.recognizer.slop = CGFloat(slop)
      }
    }
  }
}

/// The Grip's square of 44 points. It takes no touch itself, so a touch that
/// lands in it goes to the view under it, a link or a control. Its recognizer
/// on the window watches that touch and takes it only on the hold or the drag.
///
/// The recognizer is on the window, outside React Native's root view, for two
/// reasons. It sees the touch whatever view under the Grip gets it. And React
/// Native's touch handler gives way to a recognizer from outside its root
/// view that cancels touches, so a React Native responder under the Grip,
/// such as the Terminal Screen's mouse layer, loses the touch when the Grip
/// takes it.
///
/// Each other recognizer that sees the touch waits for this one to fail, so a
/// page or the Surface does not scroll from the square, and its tap runs when
/// the finger lifts before the hold.
internal final class GripTouchView: ExpoView, UIGestureRecognizerDelegate {
  let onGripTouch = EventDispatcher()
  /// Off cancels a touch in progress.
  var enabled = false {
    didSet { recognizer.isEnabled = enabled }
  }
  let recognizer = GripRecognizer()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    recognizer.cancelsTouchesInView = true
    recognizer.delaysTouchesBegan = false
    recognizer.delaysTouchesEnded = false
    recognizer.isEnabled = false
    recognizer.delegate = self
    recognizer.onPhase = { [weak self] phase, point in
      self?.onGripTouch(["phase": phase, "x": point.x, "y": point.y])
    }
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? { nil }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    recognizer.view?.removeGestureRecognizer(recognizer)
    window?.addGestureRecognizer(recognizer)
  }

  /// A touch in the square, while nothing drawn above the Grip is under the
  /// finger: not a sheet, not a screen on top, not the Edge Drawer.
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard enabled, window != nil, bounds.contains(touch.location(in: self)) else { return false }
    guard let touched = touch.view else { return true }
    return !Self.isDrawn(touched, above: self)
  }

  /// The view's own recognizers, and the Grip's on other screens, see the
  /// touch only after this one fails. The window's own system gates stay free.
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                         shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
    guard let window, let view = other.view, !(other is GripRecognizer) else { return false }
    return view !== window && view.isDescendant(of: window)
  }

  /// Whether `view` is drawn above `grip`: at the first ancestor they share,
  /// the branch that holds `view` comes after the branch that holds `grip`.
  /// An ancestor of the Grip, such as the screen under it, is not above it.
  static func isDrawn(_ view: UIView, above grip: UIView) -> Bool {
    var gripBranch: [UIView: UIView] = [:]
    var child: UIView = grip
    while let parent = child.superview {
      gripBranch[parent] = child
      child = parent
    }
    if view === grip || gripBranch[view] != nil { return false }
    var branch = view
    while let parent = branch.superview {
      if let theirs = gripBranch[parent] {
        let subviews = parent.subviews
        guard let mine = subviews.firstIndex(of: branch), let other = subviews.firstIndex(of: theirs) else { return false }
        return mine > other
      }
      branch = parent
    }
    return false
  }
}

/// One finger on the Grip. It begins when the finger stays still for `hold`
/// or moves `slop` first, and fails when it lifts before that: then the touch
/// was a tap for the view under the Grip. `onPhase` tells JavaScript each
/// step, with the point in the window:
///
/// - `down` the finger landed; `pass` it lifted before the hold, or was taken
///   away before it
/// - `hold` or `drag` the recognizer began, and the content's touch is cancelled
/// - `move`, then `lift` or `cancel` while it runs
internal final class GripRecognizer: UIGestureRecognizer {
  var hold: TimeInterval = 0.25
  var slop: CGFloat = 20
  var onPhase: ((String, CGPoint) -> Void)?

  private var finger: UITouch?
  private var landed = CGPoint.zero
  private var timer: Timer?
  /// The last step said, so a reset after a cancel by UIKit still ends the touch once.
  private var ended = true

  init() {
    super.init(target: nil, action: nil)
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    for touch in touches where touch !== finger {
      guard finger == nil, state == .possible else {
        ignore(touch, for: event)
        continue
      }
      finger = touch
      ended = false
      landed = touch.location(in: nil)
      emit("down", landed)
      let timer = Timer(timeInterval: hold, repeats: false) { [weak self] _ in self?.held() }
      RunLoop.main.add(timer, forMode: .common)
      self.timer = timer
    }
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let finger, touches.contains(finger) else { return }
    let point = finger.location(in: nil)
    switch state {
    case .possible:
      guard hypot(point.x - landed.x, point.y - landed.y) > slop else { return }
      begin("drag", point)
    case .began, .changed:
      state = .changed
      emit("move", point)
    default:
      break
    }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let finger, touches.contains(finger) else { return }
    let point = finger.location(in: nil)
    if state == .possible {
      finish("pass", point)
      state = .failed
    } else {
      finish("lift", point)
      state = .ended
    }
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let finger, touches.contains(finger) else { return }
    let point = finger.location(in: nil)
    if state == .possible {
      finish("pass", point)
      state = .failed
    } else {
      finish("cancel", point)
      state = .cancelled
    }
  }

  override func reset() {
    super.reset()
    // UIKit cancels or fails the recognizer itself when it is turned off or
    // another recognizer wins: JavaScript still hears that the touch ended.
    if !ended { finish("cancel", finger?.location(in: nil) ?? landed) }
    timer?.invalidate()
    timer = nil
    finger = nil
  }

  private func held() {
    timer = nil
    guard let finger, state == .possible else { return }
    begin("hold", finger.location(in: nil))
  }

  private func begin(_ phase: String, _ point: CGPoint) {
    timer?.invalidate()
    timer = nil
    state = .began
    // Another recognizer can still win the touch, and then this one has failed.
    guard state == .began else { return }
    emit(phase, point)
  }

  private func finish(_ phase: String, _ point: CGPoint) {
    guard !ended else { return }
    ended = true
    timer?.invalidate()
    timer = nil
    emit(phase, point)
  }

  private func emit(_ phase: String, _ point: CGPoint) {
    onPhase?(phase, point)
  }
}
