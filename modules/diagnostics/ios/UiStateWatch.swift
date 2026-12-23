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
/// `e2e/lib/agent-device.sh` reads it before each press. While the screen is
/// still, it also keeps `Documents/muxify-edge-pop` up to date: see
/// `EdgePopReport`.
///
/// The sandbox makes the file before the app starts. With no file the watch
/// does not start, so a run by hand and a Release build pay nothing.
final class UiStateWatch {
  private let file: URL
  private let edgePopFile: URL
  /// What `edgePopFile` says, and when it was last read from the screen.
  private var edgePopWritten: String?
  private var edgePopReadAt: CFTimeInterval = 0
  private var link: CADisplayLink?
  private var observers: [NSObjectProtocol] = []
  /// Set from a keyboard frame change until its animation has ended.
  private var keyboardMovesUntil: CFTimeInterval = 0
  /// Keyboard frame changes since the screen was last still, and where the
  /// last one went. A wait that ends on the keyboard then says whether the
  /// keyboard kept moving or this watch stopped writing (#219).
  private var keyboardChanges = 0
  private var keyboardEnd = CGRect.zero
  /// What the file says moves; "" for quiet, nil before the first write.
  private var written: String?

  private init(file: URL) {
    self.file = file
    edgePopFile = file.deletingLastPathComponent().appendingPathComponent("muxify-edge-pop")
  }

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
        guard let self else { return }
        let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
        self.keyboardMovesUntil = CACurrentMediaTime() + duration
        self.keyboardChanges += 1
        self.keyboardEnd = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue ?? .zero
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
    let moving = whatMoves() ?? ""
    if moving.isEmpty {
      keyboardChanges = 0
      reportEdgePop()
    }
    guard moving != written else { return }
    written = moving
    let ms = Int64(Date().timeIntervalSince1970 * 1000)
    let line = moving.isEmpty ? "quiet \(ms)\n" : "busy \(ms) \(moving)\n"
    try? line.data(using: .utf8)?.write(to: file, options: .atomic)
  }

  /// The edge pop report, read from the screen at most four times a second.
  private func reportEdgePop() {
    let now = CACurrentMediaTime()
    guard now - edgePopReadAt >= 0.25 else { return }
    edgePopReadAt = now
    let report = EdgePopReport.lines(in: UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows))
    guard report != edgePopWritten else { return }
    edgePopWritten = report
    try? report.data(using: .utf8)?.write(to: edgePopFile, options: .atomic)
  }

  /// What still moves, or nil when nothing does.
  private func whatMoves() -> String? {
    if CACurrentMediaTime() < keyboardMovesUntil {
      let end = keyboardEnd
      return "the software keyboard: \(keyboardChanges) frame changes, the last to y \(Int(end.minY)) height \(Int(end.height))"
    }
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows)
    for window in windows where !window.isHidden {
      if let root = window.rootViewController, let moving = transition(in: root) { return moving }
      if let moving = animation(in: window.layer) { return moving }
    }
    return nil
  }

  /// The deepest controller in a transition: a parent's `transitionCoordinator`
  /// is set while any controller under it moves, and Expo's root is a plain
  /// UIViewController, which names nothing.
  private func transition(in controller: UIViewController) -> String? {
    for child in controller.children {
      if let moving = transition(in: child) { return moving }
    }
    if let presented = controller.presentedViewController, presented.presentingViewController === controller,
       let moving = transition(in: presented) {
      return moving
    }
    let how = controller.isBeingPresented ? "presented" : controller.isBeingDismissed ? "dismissed" : nil
    guard controller.transitionCoordinator != nil || how != nil else { return nil }
    let coordinator = controller.transitionCoordinator.map { each in
      [each.isAnimated ? "animated" : nil, each.isInteractive ? "interactive" : nil, each.isCancelled ? "cancelled" : nil,
       each.initiallyInteractive ? "initially interactive" : nil, "\(Int(each.transitionDuration * 1000)) ms",
       "from \(each.viewController(forKey: .from).map { "\(type(of: $0))" } ?? "none")",
       "to \(each.viewController(forKey: .to).map { "\(type(of: $0))" } ?? "none")"]
        .compactMap { $0 }.joined(separator: " ")
    }
    let presented = controller.presentedViewController.map { over in
      let state = [over.isBeingPresented ? "being presented" : nil, over.isBeingDismissed ? "being dismissed" : nil,
                   over.viewIfLoaded?.window == nil ? "not in a window" : "in a window",
                   over.viewIfLoaded.map { "at y \(Int($0.convert($0.bounds, to: nil).minY))" }]
        .compactMap { $0 }.joined(separator: ", ")
      return ", over it \(type(of: over)) (\(state))"
    } ?? ""
    return "a transition of \(type(of: controller))\(how.map { " (being \($0))" } ?? "")\(coordinator.map { " [\($0)]" } ?? "")\(presented)"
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
