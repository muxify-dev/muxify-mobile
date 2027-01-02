import ExpoModulesCore
import UIKit
import UniformTypeIdentifiers

// Snapshot item providers at the user's Paste action, before crossing to JS.
// A Promise owns preparation after that, even if its Pane's view unmounts.
private enum PastedImages {
  static var providers: [String: (NSItemProvider, String)] = [:]
}

/// Lines for the App Log about who gets the keys that the user types in a Composer: the user saw typed letters
/// not show in the Chat View's Composer, while the keyboard's shift changed as if they went somewhere. The lines
/// give lengths and counts only, never the text.
enum ComposerLog {
  static var write: ((String) -> Void)?
  private static var nextId = 0
  /// The Composer fields that exist now, to tell which one is on the screen.
  static let fields = NSHashTable<ComposerInputView>.weakObjects()
  private static var observers: [NSObjectProtocol] = []

  static func say(_ text: String) { write?(text) }

  static func newId() -> Int {
    nextId += 1
    return nextId
  }

  /// Says who holds the keys when the keyboard comes up and when the app comes back to the front: a Composer
  /// field, or a view that takes text and is not one.
  static func watch() {
    guard observers.isEmpty else { return }
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: UIResponder.keyboardWillShowNotification, object: nil, queue: .main) { _ in
      say("keyboard up, keys at \(holder())")
    })
    observers.append(center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
      say("app active, keys at \(holder())")
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) { say("1 s after active, keys at \(holder())") }
    })
  }

  /// Says who holds the keys at a moment that JS names, and again 1 s later, after the native views have drawn it.
  static func sayKeys(after why: String) {
    say("\(why), keys at \(holder())")
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { say("1 s after \(why), keys at \(holder())") }
  }

  /// The keyboard session that iOS gave the field, as a number: a new number says iOS connected the keyboard again.
  private static let sessions = NSMapTable<AnyObject, NSNumber>.weakToStrongObjects()
  private static var nextSession = 0

  static func session(_ delegate: UITextInputDelegate?) -> String {
    guard let delegate else { return " with no keyboard session" }
    if let known = sessions.object(forKey: delegate as AnyObject) { return ", keyboard session \(known.intValue)" }
    nextSession += 1
    sessions.setObject(NSNumber(value: nextSession), forKey: delegate as AnyObject)
    return ", keyboard session \(nextSession)"
  }

  static func holder() -> String {
    found = nil
    UIApplication.shared.sendAction(#selector(UIResponder.muxifyComposerFindFirst(_:)), to: nil, from: nil, for: nil)
    let shown = fields.allObjects.filter { $0.window != nil }.map { "#\($0.logId)" }
    let composers = shown.isEmpty ? "no Composer on a window" : "Composer \(shown.joined(separator: ", ")) on a window"
    guard let responder = found else { return "nothing; \(composers)" }
    if let input = responder as? PasteTextView, let field = input.superview as? ComposerInputView {
      return "Composer #\(field.logId)\(field.window == nil ? " off its window" : "")\(field.isOnScreen ? "" : " hidden")"
        + "\(input.isEditable ? "" : " locked")\(session(input.inputDelegate)); \(composers)"
    }
    return "\(type(of: responder)); \(composers)"
  }

  static weak var found: UIResponder?
}

extension UIResponder {
  @objc func muxifyComposerFindFirst(_ sender: Any?) { ComposerLog.found = self }
}

public class ComposerInputModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ComposerInput")
    Events("onLog")
    OnCreate {
      ComposerLog.write = { [weak self] text in self?.sendEvent("onLog", ["text": text]) }
      ComposerLog.watch()
    }

    AsyncFunction("preparePaste") { (id: String, promise: Promise) in
      guard let (provider, type) = PastedImages.providers[id] else {
        promise.reject("PASTE_MISSING", "The pasted image is no longer available.")
        return
      }
      provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
        guard let url else {
          promise.reject("PASTE_READ", error?.localizedDescription ?? "Couldn’t read the pasted image.")
          return
        }
        do {
          let directory = FileManager.default.temporaryDirectory.appendingPathComponent("muxify-paste-\(UUID().uuidString)")
          try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
          let ext = UTType(type)?.preferredFilenameExtension ?? "png"
          let file = directory.appendingPathComponent("image.\(ext)")
          try FileManager.default.copyItem(at: url, to: file)
          promise.resolve(["uri": file.absoluteString, "name": file.lastPathComponent])
        } catch {
          promise.reject("PASTE_COPY", error.localizedDescription)
        }
      }
    }.runOnQueue(.main)

    AsyncFunction("releasePaste") { (id: String) in
      _ = PastedImages.providers.removeValue(forKey: id)
    }.runOnQueue(.main)

    AsyncFunction("sayKeys") { (why: String) in
      ComposerLog.sayKeys(after: why)
    }.runOnQueue(.main)

    View(ComposerInputView.self) {
      Events("onTextChange", "onImagePaste", "onContentHeight", "onSubmit", "onKeyboardUser")
      Prop("value") { (view: ComposerInputView, value: ComposerText) in
        guard view.input.text != value.text else { return }
        let counts = "app's count \(value.eventCount), field's \(view.eventCount)"
        if value.eventCount >= view.eventCount && view.input.markedTextRange == nil {
          ComposerLog.say("#\(view.logId) app set \(view.input.text.count) → \(value.text.count) characters (\(counts))")
          view.input.text = value.text
          view.typedSinceSaid = 0
          view.keyboardSaid = []
          view.textDidChange()
        } else if view.input.markedTextRange != nil {
          ComposerLog.say("#\(view.logId) kept \(view.input.text.count) characters while composing, app has \(value.text.count) (\(counts))")
        }
      }
      Prop("placeholder") { (view: ComposerInputView, text: String) in
        view.placeholder.text = text
        view.setNeedsLayout()
      }
      Prop("maxLines") { (view: ComposerInputView, lines: Int) in
        view.maxLines = lines
        view.setNeedsLayout()
      }
      Prop("cornerButton") { (view: ComposerInputView, side: Double) in
        view.setCornerButton(CGFloat(side))
      }
      Prop("cornerWidth") { (view: ComposerInputView, width: Double) in
        view.cornerWidth = CGFloat(width)
        view.setCornerButton(view.cornerButton)
      }
      Prop("softTail") { (view: ComposerInputView, count: Int) in view.softTail = count }
      OnViewDidUpdateProps { (view: ComposerInputView) in view.drawSoftTail() }
      Prop("enterSends") { (view: ComposerInputView, sends: Bool) in view.input.enterSends = sends }
      Prop("editable") { (view: ComposerInputView, editable: Bool) in view.setEditable(editable) }
      Prop("dark") { (view: ComposerInputView, dark: Bool) in
        view.overrideUserInterfaceStyle = dark ? .dark : .light
        view.input.keyboardAppearance = dark ? .dark : .light
      }
      Prop("textColor") { (view: ComposerInputView, color: UIColor) in
        view.textColor = color
        view.input.textColor = color
      }
      Prop("tintColor") { (view: ComposerInputView, color: UIColor) in view.input.tintColor = color }
      AsyncFunction("focus") { (view: ComposerInputView) in view.takeKeys() }
      AsyncFunction("blur") { (view: ComposerInputView) in view.giveUpKeys() }
      AsyncFunction("paste") { (view: ComposerInputView) in view.input.paste(nil) }
    }
  }
}

internal struct ComposerText: Record {
  @Field var text: String = ""
  @Field var eventCount: Int = 0
}

internal final class PasteTextView: UITextView {
  var imagePaste: ((NSItemProvider, String) -> Void)?
  var submit: (() -> Void)?
  /// In the Chat View, ↩ from a hardware keyboard sends.
  var enterSends = false
  /// The ↩ that sent: its other press events stay away from the text, as its press did.
  private var sendPress: UIPress?

  /// ⌘↩ sends the Draft. The Keyboard Shortcut registry lets this command
  /// come before its own ⌘↩, New Session here, while this field has the keys.
  override var keyCommands: [UIKeyCommand]? {
    let send = UIKeyCommand(title: "Send", action: #selector(sendDraft), input: "\r", modifierFlags: .command)
    send.wantsPriorityOverSystemBehavior = true
    return (super.keyCommands ?? []) + [send]
  }

  @objc private func sendDraft() { submit?() }

  /// The keyboard edits the field only through these calls, before the field changes. A line from them with no
  /// "typed" line after it says the field refused the edit; no line from them says the keyboard sent nothing.
  override func insertText(_ text: String) {
    keyboardSends("a letter")
    super.insertText(text)
  }

  override func deleteBackward() {
    keyboardSends("a delete")
    super.deleteBackward()
  }

  override func setMarkedText(_ markedText: String?, selectedRange: NSRange) {
    keyboardSends("marked text")
    super.setMarkedText(markedText, selectedRange: selectedRange)
  }

  override func unmarkText() {
    keyboardSends("the end of marked text")
    super.unmarkText()
  }

  override func replace(_ range: UITextRange, withText text: String) {
    keyboardSends("a replace")
    super.replace(range, withText: text)
  }

  /// One line for each kind of call after each move of the keys, not one per key. Never the text.
  private func keyboardSends(_ kind: String) {
    guard let field = superview as? ComposerInputView, !field.keyboardSaid.contains(kind) else { return }
    field.keyboardSaid.insert(kind)
    ComposerLog.say("#\(field.logId) the keyboard sends \(kind)\(isEditable ? "" : ", locked")")
  }

  @discardableResult
  override func resignFirstResponder() -> Bool {
    let gave = super.resignFirstResponder()
    (superview as? ComposerInputView)?.sayKeys(gave ? "gave up the keys" : "kept the keys")
    return gave
  }

  /// Tells the app that this field has the keys, and hands it the way to type the keys that it held while no
  /// input had them. The names and the plain Foundation values are the whole contract: see `HeldKeys` in the
  /// KeyCommands module.
  @discardableResult
  override func becomeFirstResponder() -> Bool {
    let took = super.becomeFirstResponder()
    (superview as? ComposerInputView)?.sayKeys(took ? "took the keys" : "did not take the keys")
    if took {
      // One turn of the run loop later: the keyboard learns the field's text from the keys typed after it is
      // set up, and text put in while it sets up is not seen by its auto-capitalisation (the next key came out
      // as a capital letter).
      let replay: ([[String: Any]]) -> Void = { [weak self] keys in
        DispatchQueue.main.async {
          self?.typeHeldKeys(keys)
          self?.relearnText()
        }
      }
      NotificationCenter.default.post(name: Notification.Name("dev.muxify.keyInputReady"), object: self, userInfo: ["replay": replay])
    }
    return took
  }

  /// The keyboard shifts the next letter at the start of a sentence, and it learns that the start has passed only
  /// from the keys it handles itself. Replayed text did not go through it: a move of the caret makes it read the
  /// field's text again, so the key after a replayed one is not a capital letter.
  private func relearnText() {
    let caret = selectedRange
    selectedRange = NSRange(location: 0, length: 0)
    selectedRange = caret
  }

  /// The held keys as this field would have typed them: text, ↩ (which sends, in the Chat View) and delete. A
  /// control or command chord is a command and not text, and a key with a name (an arrow) has more than one character.
  private func typeHeldKeys(_ keys: [[String: Any]]) {
    for key in keys {
      let flags = UIKeyModifierFlags(rawValue: key["modifiers"] as? Int ?? 0)
      let code = key["keyCode"] as? Int ?? 0
      let text = key["characters"] as? String ?? ""
      if code == UIKeyboardHIDUsage.keyboardReturnOrEnter.rawValue || code == UIKeyboardHIDUsage.keypadEnter.rawValue {
        if enterSends && flags.isDisjoint(with: [.shift, .alternate, .command, .control]) { submit?() } else { insertText("\n") }
      } else if code == UIKeyboardHIDUsage.keyboardDeleteOrBackspace.rawValue {
        deleteBackward()
      } else if flags.isDisjoint(with: [.control, .command]), text.count == 1, text.unicodeScalars.allSatisfy({
        !CharacterSet.controlCharacters.contains($0) && !(0xF700...0xF8FF).contains($0.value)
      }) {
        insertText(text)
      }
    }
  }

  /// ↩ sends and ⇧↩ or ⌥↩ makes a new line, as in the desktop's Chat View. While an input method composes, ↩ is
  /// its own: it confirms the text. Only a hardware keyboard gives presses; the on-screen Return comes as text.
  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    if enterSends, markedTextRange == nil, presses.count == 1, let press = presses.first, let key = press.key,
       key.keyCode == .keyboardReturnOrEnter || key.keyCode == .keypadEnter,
       key.modifierFlags.isDisjoint(with: [.shift, .alternate, .command, .control]) {
      sendPress = press
      submit?()
      return
    }
    super.pressesBegan(presses, with: event)
  }

  override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    super.pressesEnded(pressesForText(presses), with: event)
  }

  override func pressesCancelled(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    super.pressesCancelled(pressesForText(presses), with: event)
  }

  private func pressesForText(_ presses: Set<UIPress>) -> Set<UIPress> {
    guard let sent = sendPress, presses.contains(sent) else { return presses }
    sendPress = nil
    return presses.subtracting([sent])
  }

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    if action == #selector(paste(_:)), isEditable, UIPasteboard.general.hasImages { return true }
    return super.canPerformAction(action, withSender: sender)
  }

  override func paste(_ sender: Any?) {
    guard isEditable else { return }
    if UIPasteboard.general.hasImages {
      var handled = false
      for provider in UIPasteboard.general.itemProviders {
        if let type = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: .image) == true }) {
          handled = true
          imagePaste?(provider, type)
        }
      }
      if handled { return }
    }
    super.paste(sender)
  }
}

internal final class ComposerInputView: ExpoView, UITextViewDelegate, UIGestureRecognizerDelegate {
  let input = PasteTextView()
  let onTextChange = EventDispatcher()
  let onImagePaste = EventDispatcher()
  let onContentHeight = EventDispatcher()
  let onSubmit = EventDispatcher()
  let onKeyboardUser = EventDispatcher()
  /// Shown in the empty field. UITextView has no placeholder of its own.
  let placeholder = UILabel()
  /// When above 0, the field reports the height its text needs, up to this many lines; the text scrolls past them.
  var maxLines = 0
  var eventCount = 0
  private var reportedHeight: CGFloat = 0
  /// More than 0 while the app itself moves the keys (focus, blur, the lock of a send).
  private var driving = 0
  /// The field is going off the screen, which takes its keys away: not the user's doing.
  private var leaving = false
  /// The app asked for the keys before the field was on a window.
  private var keysWhenOnWindow = false
  /// The field's number in the App Log.
  let logId = ComposerLog.newId()
  /// Typed changes since the last line about them: one line per run of typing, not one per key.
  var typedSinceSaid = 0
  /// The kinds of keyboard call said since the last line about the keys.
  var keyboardSaid: Set<String> = []

  var isOnScreen: Bool {
    var view: UIView? = self
    while let current = view {
      if current.isHidden || current.alpha < 0.01 { return false }
      view = current.superview
    }
    return window != nil
  }

  func sayKeys(_ what: String) {
    ComposerLog.say("#\(logId) \(what)\(driving > 0 ? " for the app" : "")\(window == nil ? ", off its window" : "")")
    typedSinceSaid = 0
    keyboardSaid = []
  }

  /// Runs a change of the keys that the app asked for, so the field does not report it as the user's.
  func drive<T>(_ change: () -> T) -> T {
    driving += 1
    defer { driving -= 1 }
    return change()
  }

  /// The app asks for the keys. A field that has just mounted may not be on a window yet, so it takes them when it is.
  func takeKeys() -> Bool {
    guard window != nil else {
      keysWhenOnWindow = true
      return false
    }
    keysWhenOnWindow = false
    let taken = drive { input.becomeFirstResponder() }
    if !taken {
      // The window can be in the middle of a layout or a change of its first responder: once more, after it.
      DispatchQueue.main.async { [weak self] in _ = self?.drive { self?.input.becomeFirstResponder() } }
    }
    return taken
  }

  func giveUpKeys() -> Bool {
    keysWhenOnWindow = false
    return drive { input.resignFirstResponder() }
  }

  override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    if newWindow == nil { leaving = true }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    ComposerLog.say("#\(logId) \(window == nil ? "left its window" : "on a window")\(input.isFirstResponder ? ", has the keys" : "")")
    leaving = window == nil
    if window != nil && keysWhenOnWindow { _ = takeKeys() }
  }

  /// Tells JS that the user, not the app, put the keyboard up or took it down.
  private func userMovedKeys(_ focused: Bool) {
    if driving == 0 && !leaving { onKeyboardUser(["focused": focused]) }
  }

  func textViewDidBeginEditing(_ textView: UITextView) { userMovedKeys(true) }
  func textViewDidEndEditing(_ textView: UITextView) { userMovedKeys(false) }

  /// Whether the field had the keys when the tap began.
  private var hadKeysAtTap = false

  /// A tap on a field that has the keys begins no editing, so it reports nothing. The app can have given the
  /// keys (a physical keyboard that iOS later shows to be stale), and then takes them back. So that tap too
  /// tells JS that the user wants the keys, as a tap on the Pane's Surface does.
  @objc private func tapped(_ tap: UITapGestureRecognizer) {
    if tap.state == .ended && hadKeysAtTap { userMovedKeys(true) }
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    hadKeysAtTap = input.isFirstResponder
    return true
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                         shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    ComposerLog.fields.add(self)
    ComposerLog.say("#\(logId) made")
    input.backgroundColor = .clear
    input.font = .preferredFont(forTextStyle: .body)
    input.adjustsFontForContentSizeCategory = true
    input.accessibilityLabel = "Message"
    input.accessibilityIdentifier = "composer-input"
    input.delegate = self
    let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
    tap.cancelsTouchesInView = false
    tap.delegate = self
    input.addGestureRecognizer(tap)
    input.textContainerInset = UIEdgeInsets(top: 8, left: 6, bottom: 8, right: 6)
    input.imagePaste = { [weak self] provider, type in
      let id = UUID().uuidString
      PastedImages.providers[id] = (provider, type)
      self?.onImagePaste(["id": id])
    }
    input.submit = { [weak self] in self?.onSubmit([:]) }
    placeholder.font = input.font
    placeholder.adjustsFontForContentSizeCategory = true
    placeholder.textColor = .placeholderText
    placeholder.isAccessibilityElement = false
    input.addSubview(placeholder)
    addSubview(input)
  }

  private(set) var cornerButton: CGFloat = 0
  /// The width of what sits in the corner when it is wider than one button, or 0.
  var cornerWidth: CGFloat = 0
  /// How many of the text's last UTF-16 units voice typing can still change. They are grey.
  var softTail = 0
  private var drewSoftTail = false
  /// The field reads its own colour back from its first letter, which can be grey.
  var textColor = UIColor.label

  /// Runs after the props of one update, because the tail and the text come together.
  func drawSoftTail() {
    guard softTail > 0 || drewSoftTail, input.markedTextRange == nil else { return }
    drewSoftTail = softTail > 0
    let length = input.textStorage.length
    let soft = min(softTail, length)
    let color = textColor
    input.textStorage.addAttribute(.foregroundColor, value: color, range: NSRange(location: 0, length: length - soft))
    input.textStorage.addAttribute(
      .foregroundColor, value: color.withAlphaComponent(0.5), range: NSRange(location: length - soft, length: soft))
    input.typingAttributes[.foregroundColor] = color
  }

  /// A button of this side sits over the bottom trailing corner. The text wraps before it, and the scroll
  /// indicator, which stays at the trailing edge, stops above it.
  func setCornerButton(_ side: CGFloat) {
    cornerButton = side
    input.textContainerInset.right = 6 + max(side, cornerWidth)
    input.verticalScrollIndicatorInsets.bottom = side
    setNeedsLayout()
  }

  /// A send locks the field, which takes the keys from it. The screen's keyboard rule gives them back: JS asks
  /// for them again when the field is editable, so this view never takes the keys by itself.
  func setEditable(_ editable: Bool) {
    drive { input.isEditable = editable }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    input.frame = bounds
    let inset = input.textContainerInset
    let padding = input.textContainer.lineFragmentPadding
    placeholder.frame = CGRect(
      x: inset.left + padding, y: inset.top,
      width: max(0, bounds.width - inset.left - inset.right - 2 * padding),
      height: placeholder.font.lineHeight)
    textDidChange()
  }

  func textViewDidChange(_ textView: UITextView) {
    eventCount += 1
    // The first change after the field took the keys, or after the app set its text, says that typing reaches it.
    if typedSinceSaid == 0 {
      ComposerLog.say("#\(logId) typed: \(textView.text.count) characters, count \(eventCount)\(isOnScreen ? "" : ", hidden")")
    }
    typedSinceSaid += 1
    onTextChange(["text": textView.text ?? "", "eventCount": eventCount])
    textDidChange()
  }

  /// Hides the placeholder under text, and tells JS the height the text needs, so the field grows line by line.
  func textDidChange() {
    placeholder.isHidden = !input.text.isEmpty
    guard maxLines > 0, bounds.width > 0, let font = input.font else { return }
    let inset = input.textContainerInset
    let needed = input.sizeThatFits(CGSize(width: bounds.width, height: .greatestFiniteMagnitude)).height
    let height = ceil(min(needed, font.lineHeight * CGFloat(maxLines) + inset.top + inset.bottom))
    if height != reportedHeight {
      reportedHeight = height
      onContentHeight(["height": height])
    }
  }
}
