import QuartzCore
import UIKit

/// Tells the e2e suites whether the screen still moves, in a Debug build only.
///
/// A suite acts through agent-device, which finds its target in the
/// accessibility tree. That tree can stay the same while UIKit still runs a
/// transition: the software keyboard slides in, a sheet closes, a screen pops.
/// A tap in that time is lost: Back did nothing in unread-on-visit, and a key
/// typed nothing in key-row (11 Dec 2026). So on each frame this looks for an
/// animation that will end in the app's windows, and writes each change of
/// the answer to `Documents/muxify-ui-state`: `quiet <ms>` or
/// `busy <ms> <what moves>`, with the epoch time of the change. It writes the
/// file itself, so a late JS thread cannot hold the answer back.
/// `e2e/lib/agent-device.sh` reads it before each press.
///
/// The sandbox makes the file before the app starts. With no file the watch
/// does not start, so a run by hand and a Release build pay nothing.
final class UiStateWatch {
  private let file: URL
  private var link: CADisplayLink?
  private var observers: [NSObjectProtocol] = []
  /// Set from a keyboard frame change until its animation has ended.
  private var keyboardMovesUntil: CFTimeInterval = 0
  private var written: Bool?

  private init(file: URL) { self.file = file }

  /// The watch, when the sandbox asked for one.
  static func make() -> UiStateWatch? {
    #if DEBUG
    guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return nil }
    let file = documents.appendingPathComponent("muxify-ui-state")
    guard FileManager.default.fileExists(atPath: file.path) else { return nil }
    return UiStateWatch(file: file)
    #else
    return nil
    #endif
  }

  func start() {
    DispatchQueue.main.async { [self] in
      guard link == nil else { return }
      // The keyboard's own animation runs in another process; the app sees its
      // start and its length in the notification.
      observers.append(NotificationCenter.default.addObserver(
        forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main
      ) { [weak self] note in
        let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
        self?.keyboardMovesUntil = CACurrentMediaTime() + duration
      })
      let link = CADisplayLink(target: self, selector: #selector(frame))
      link.add(to: .main, forMode: .common)
      self.link = link
    }
  }

  func stop() {
    DispatchQueue.main.async { [self] in
      link?.invalidate()
      link = nil
      observers.forEach(NotificationCenter.default.removeObserver)
      observers.removeAll()
    }
  }

  @objc private func frame() {
    let moving = whatMoves()
    let quiet = moving == nil
    guard quiet != written else { return }
    written = quiet
    let ms = Int64(Date().timeIntervalSince1970 * 1000)
    let line = quiet ? "quiet \(ms)\n" : "busy \(ms) \(moving!)\n"
    try? line.data(using: .utf8)?.write(to: file, options: .atomic)
  }

  /// What still moves, or nil when nothing does.
  private func whatMoves() -> String? {
    if CACurrentMediaTime() < keyboardMovesUntil { return "the software keyboard" }
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows)
    for window in windows where !window.isHidden {
      if let root = window.rootViewController, let moving = transition(in: root) { return moving }
      if let moving = animation(in: window.layer) { return moving }
    }
    return nil
  }

  private func transition(in controller: UIViewController) -> String? {
    if controller.transitionCoordinator != nil || controller.isBeingPresented || controller.isBeingDismissed {
      return "a transition of \(type(of: controller))"
    }
    for child in controller.children {
      if let moving = transition(in: child) { return moving }
    }
    if let presented = controller.presentedViewController, presented.presentingViewController === controller {
      return transition(in: presented)
    }
    return nil
  }

  /// An animation that will end, on a layer that shows. A caret's blink and a
  /// spinner repeat forever, and an animation kept after its end holds its
  /// last frame: neither moves the screen towards a new place. A hidden or
  /// clear layer shows nothing, with all its sublayers: the spinner of a
  /// Refresh Control that does not refresh runs there.
  private func animation(in layer: CALayer) -> String? {
    let opacity = layer.presentation()?.opacity ?? layer.opacity
    if layer.isHidden || (opacity == 0 && layer.opacity == 0) { return nil }
    for key in layer.animationKeys() ?? [] {
      guard let animation = layer.animation(forKey: key) else { continue }
      if animation.repeatCount > 1000 || animation.repeatDuration > 1000 || !animation.isRemovedOnCompletion { continue }
      let owner = (layer.delegate as? UIView).map { "\(type(of: $0))" } ?? "\(type(of: layer))"
      return "\(owner) \(key)"
    }
    for sublayer in layer.sublayers ?? [] {
      if let moving = animation(in: sublayer) { return moving }
    }
    return nil
  }
}
