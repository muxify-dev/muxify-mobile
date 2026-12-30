import UIKit

/// One row of the native Chat View list. It draws the `RowDrawing` that the layout measured, sends a tap on
/// one of its targets to `onAction`, a tap on a link to `onLink`, an item of a link's menu to `onLinkAction`, and
/// Copy Message or Select Text from the edit menu of a selection to `onEntryAction`, on a message row only.
final class ChatRowCell: UICollectionViewCell {
  static let reuse = "row"

  var onAction: ((RowAction) -> Void)?
  var onLink: ((String) -> Void)?
  var onLinkAction: ((String, ChatListEvent.LinkAction) -> Void)?
  var onEntryAction: ((ChatListEvent.EntryAction) -> Void)? {
    didSet { for text in texts.all { text.onEntryAction = onEntryAction } }
  }

  // The views of each kind. A drawing takes them in order, and the cell makes more when a drawing needs them.
  private var texts = Pool<RowText>(make: { makeRowText(RowText.self) })
  private var labels = Pool<UILabel>(make: UILabel.init)
  private var symbols = Pool<UIImageView>(make: UIImageView.init)
  private var shapes = Pool<UIView>(make: UIView.init)
  private var buttons = Pool<RowButton>(make: RowButton.init)
  private var copies = Pool<CopyButton>(make: CopyButton.init)
  /// The views of the drawing, with their frames, in the order the drawing gives.
  private var shown: [(UIView, CGRect)] = []

  override init(frame: CGRect) {
    super.init(frame: frame)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func show(_ drawing: RowDrawing) {
    for pool in [texts.all, labels.all, symbols.all, shapes.all, buttons.all, copies.all] as [[UIView]] { pool.forEach { $0.isHidden = true } }
    texts.reset(); labels.reset(); symbols.reset(); shapes.reset(); buttons.reset(); copies.reset()
    shown = drawing.pieces.map { placed in
      let view = view(for: placed.piece)
      view.alpha = placed.alpha
      view.accessibilityIdentifier = placed.id
      // A part that a button or the whole row speaks for is no element: VoiceOver and the e2e snapshot see it once.
      view.isAccessibilityElement = placed.speaks && (view is UILabel || view is UITextView || view is UIControl)
      return (view, placed.rect)
    }
    shown += drawing.targets.map { target in
      let button = buttons.take(in: contentView)
      button.show(target) { [weak self] in self?.onAction?(target.action) }
      return (button, target.rect)
    }
    // The buttons are the last views, so a tap finds them over the parts that they cover.
    for (view, _) in shown { contentView.bringSubviewToFront(view) }
    accessibilityIdentifier = drawing.id
    isAccessibilityElement = drawing.label != nil
    accessibilityLabel = drawing.label
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    for (view, frame) in shown {
      view.frame = frame
      view.isHidden = false
    }
  }

  /// The text view whose selection shows, if any: its Copy menu and handles are up.
  var selectedText: UITextView? {
    texts.all.first { !$0.isHidden && $0.isFirstResponder && $0.selectedRange.length > 0 }
  }

  private func view(for piece: Piece) -> UIView {
    switch piece {
    case .text(let text, let tap):
      let view = texts.take(in: contentView)
      view.attributedText = text
      view.onLink = { [weak self] link in self?.onLink?(link) }
      view.onLinkAction = { [weak self] link, action in self?.onLinkAction?(link, action) }
      view.onEntryAction = onEntryAction
      view.show(tap) { [weak self] action in self?.onAction?(action) }
      return view
    case .label(let words, let style, let lines):
      let view = labels.take(in: contentView)
      view.text = words
      view.font = style.font
      view.textColor = style.color
      view.textAlignment = style.align
      view.numberOfLines = lines
      view.lineBreakMode = lines == 1 ? .byTruncatingTail : .byWordWrapping
      return view
    case .symbol(let name, let pointSize, let color):
      let view = symbols.take(in: contentView)
      view.image = UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: pointSize))
      view.tintColor = color
      view.contentMode = .center
      return view
    case .fill(let color, let radius):
      return shape(fill: color, radius: radius, edge: nil, width: 0)
    case .edge(let color, let radius, let width):
      return shape(fill: .clear, radius: radius, edge: color, width: width)
    case .rule(let color):
      return shape(fill: color, radius: 0, edge: nil, width: 0)
    case .copy(let code, let color):
      let view = copies.take(in: contentView)
      view.show(code: code, color: color)
      return view
    }
  }

  private func shape(fill: UIColor, radius: CGFloat, edge: UIColor?, width: CGFloat) -> UIView {
    let view = shapes.take(in: contentView)
    view.backgroundColor = fill
    view.layer.cornerRadius = radius
    view.layer.borderWidth = edge == nil ? 0 : width
    view.layer.borderColor = edge?.cgColor
    view.isUserInteractionEnabled = false
    return view
  }
}

/// A row's text view. A tap on a link sends the link as JS sent it, and JS opens it (ADR 0061). A long press on
/// a link opens its link menu, with no preview (ADR 0100). In a message, the edit menu of a selection adds Copy
/// Message and Select Text, which act on the whole Entry (ADR 0101). With a tap target, a single tap that selects
/// nothing acts on the row.
final class RowText: UITextView, UITextViewDelegate, UIGestureRecognizerDelegate {
  var onLink: ((String) -> Void)?
  var onLinkAction: ((String, ChatListEvent.LinkAction) -> Void)?
  /// Set on the text of a message row: its edit menu then has the actions on the whole Entry.
  var onEntryAction: ((ChatListEvent.EntryAction) -> Void)?
  private var target: Target?
  private var onAction: ((RowAction) -> Void)?
  private lazy var tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
  private lazy var textTraits = accessibilityTraits

  func show(_ target: Target?, onAction: @escaping (RowAction) -> Void) {
    delegate = self
    self.target = target
    self.onAction = onAction
    accessibilityTraits = target == nil ? textTraits : textTraits.union(.button)
    if target != nil, tap.view == nil {
      tap.delegate = self
      addGestureRecognizer(tap)
      // A double tap selects a word: it is not two taps on the row.
      for case let other as UITapGestureRecognizer in gestureRecognizers ?? [] where other.numberOfTapsRequired > 1 { tap.require(toFail: other) }
    }
    tap.isEnabled = target != nil
  }

  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard gestureRecognizer === tap else { return super.gestureRecognizerShouldBegin(gestureRecognizer) }
    return selectedRange.length == 0
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
    gestureRecognizer === tap
  }

  @objc private func tapped() {
    if let target { onAction?(target.action) }
  }

  // A row reads as its words, as a React Native text row does: UITextView's own label is "Text view", and it
  // gives the words only as its value, which some snapshot readers cut. A row with a tap target reads as its
  // target, with the open state as the value.
  override var accessibilityLabel: String? {
    get { target?.label ?? attributedText.string }
    set {}
  }

  override var accessibilityValue: String? {
    get { target?.expanded.map { $0 ? "expanded" : "collapsed" } }
    set {}
  }

  override func accessibilityActivate() -> Bool {
    guard let target else { return super.accessibilityActivate() }
    onAction?(target.action)
    return true
  }

  private func link(at range: NSRange) -> String? {
    guard range.location < attributedText.length else { return nil }
    return attributedText.attribute(.chatLink, at: range.location, effectiveRange: nil) as? String
  }

  /// Whether UIKit can take a tap at `point` as a tap on a link. It also takes one a little beside the words, so
  /// this has a slop. When UIKit then finds no link, the text takes the keys, and the keyboard goes down.
  func hasLink(near point: CGPoint) -> Bool {
    var found = false
    attributedText.enumerateAttribute(.chatLink, in: NSRange(location: 0, length: attributedText.length)) { link, range, stop in
      guard link != nil,
            let start = position(from: beginningOfDocument, offset: range.location),
            let end = position(from: start, offset: range.length),
            let words = textRange(from: start, to: end) else { return }
      found = selectionRects(for: words).contains { $0.rect.insetBy(dx: -Self.linkSlop, dy: -Self.linkSlop).contains(point) }
      stop.pointee = ObjCBool(found)
    }
    return found
  }

  private static let linkSlop: CGFloat = 10

  @available(iOS 17.0, *)
  func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
    guard case .link = textItem.content, let link = link(at: textItem.range) else { return defaultAction }
    return UIAction { [weak self] _ in self?.onLink?(link) }
  }

  @available(iOS 17.0, *)
  func textView(_ textView: UITextView, menuConfigurationFor textItem: UITextItem, defaultMenu: UIMenu) -> UITextItem.MenuConfiguration? {
    guard case .link = textItem.content, let link = link(at: textItem.range) else { return nil }
    let local = attributedText.attribute(.chatLinkLocal, at: textItem.range.location, effectiveRange: nil) as? Bool ?? false
    // `init(menu:)` keeps the default preview, which loads the page: a nil preview shows the menu alone.
    return UITextItem.MenuConfiguration(preview: nil, menu: linkMenu(link, local: local))
  }

  /// The items of the Web View's Page Options, for one link. Each one is JS's to do: Open goes through the Link
  /// Rule as a tap does, and the others through the link actions that Page Options uses.
  private func linkMenu(_ link: String, local: Bool) -> UIMenu {
    let safari = UIAction(title: "Open in Safari", image: UIImage(systemName: "safari")) { [weak self] _ in self?.onLinkAction?(link, .safari) }
    if local { safari.attributes = .disabled }
    return UIMenu(title: link, children: [
      UIAction(title: "Open", image: UIImage(systemName: "arrow.up.right.square")) { [weak self] _ in self?.onLink?(link) },
      UIAction(title: "Copy Link", image: UIImage(systemName: "doc.on.doc")) { [weak self] _ in self?.onLinkAction?(link, .copy) },
      UIAction(title: "Share…", image: UIImage(systemName: "square.and.arrow.up")) { [weak self] _ in self?.onLinkAction?(link, .share) },
      safari,
    ])
  }

  /// The two items on the whole Entry, right after the system group that has Copy: a selection stays in one block
  /// (ADR 0072, stage 3), and these take the whole message. The edit menu pages its items, so a place at the end
  /// would put them behind "Next Page" on an iPhone.
  func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
    guard let onEntryAction else { return nil }
    let message = UIMenu(options: .displayInline, children: [
      UIAction(title: "Copy Message", image: UIImage(systemName: "doc.on.doc")) { _ in onEntryAction(.copy) },
      UIAction(title: "Select Text", image: UIImage(systemName: "selection.pin.in.out")) { _ in onEntryAction(.select) },
    ])
    var children = suggestedActions
    children.insert(message, at: min(1, children.count))
    return UIMenu(children: children)
  }

  func textView(_ textView: UITextView, shouldInteractWith URL: URL, in characterRange: NSRange, interaction: UITextItemInteraction) -> Bool {
    if interaction == .invokeDefaultAction, let link = link(at: characterRange) { onLink?(link) }
    return false
  }
}

/// The Copy button of a code block: it puts the code on the clipboard, with no fence and no language, and shows a
/// check for a second, as `CodeBlock` in `chat-markdown.tsx` does. 10 points round it also take the tap.
private final class CopyButton: UIControl {
  private let icon = UIImageView()
  private var code = ""
  private var color = UIColor.secondaryLabel
  /// Counts the copies, so an older copy's timer does not put the icon back after a newer one.
  private var copies = 0

  private static let copiedFor: TimeInterval = 1
  private static let slop: CGFloat = 10

  override init(frame: CGRect) {
    super.init(frame: frame)
    icon.contentMode = .center
    icon.isUserInteractionEnabled = false
    addSubview(icon)
    addTarget(self, action: #selector(copyCode), for: .touchUpInside)
    accessibilityTraits = .button
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func show(code: String, color: UIColor) {
    self.code = code
    self.color = color
    copies += 1
    draw(copied: false)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    icon.frame = bounds
  }

  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    bounds.insetBy(dx: -Self.slop, dy: -Self.slop).contains(point)
  }

  private func draw(copied: Bool) {
    icon.image = UIImage(systemName: copied ? "checkmark" : "doc.on.doc", withConfiguration: UIImage.SymbolConfiguration(pointSize: 14))
    icon.tintColor = color
    accessibilityLabel = copied ? "Copied" : "Copy code"
  }

  @objc private func copyCode() {
    UIPasteboard.general.string = code
    copies += 1
    let copy = copies
    draw(copied: true)
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.copiedFor) { [weak self] in
      guard let self, self.copies == copy else { return }
      self.draw(copied: false)
    }
  }
}

/// Views of one kind that a cell keeps for the rows it shows next.
private struct Pool<View: UIView> {
  let make: () -> View
  private(set) var all: [View] = []
  private var used = 0

  init(make: @escaping () -> View) { self.make = make }

  mutating func reset() { used = 0 }

  /// The next view that the drawing has not taken, made and added to `parent` when the pool has no more.
  mutating func take(in parent: UIView) -> View {
    if used == all.count {
      let view = make()
      parent.addSubview(view)
      all.append(view)
    }
    used += 1
    return all[used - 1]
  }
}

/// A clear button over a part of a row that acts on a tap: a card's head, Show all, a thread row.
private final class RowButton: UIControl {
  private var tap: (() -> Void)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    addTarget(self, action: #selector(tapped), for: .touchUpInside)
    isAccessibilityElement = true
    accessibilityTraits = .button
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func show(_ target: Target, tap: @escaping () -> Void) {
    self.tap = tap
    accessibilityLabel = target.label
    accessibilityIdentifier = target.id
    accessibilityValue = target.expanded.map { $0 ? "expanded" : "collapsed" }
  }

  @objc private func tapped() { tap?() }
}
