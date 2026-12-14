import UIKit

/// One row of the native Chat View list. It draws the `RowDrawing` that the layout measured, and sends a tap on
/// one of its targets to `onAction`.
final class ChatRowCell: UICollectionViewCell {
  static let reuse = "row"

  var onAction: ((RowAction) -> Void)?

  // The views of each kind. A drawing takes them in order, and the cell makes more when a drawing needs them.
  private var texts = Pool<UITextView>(make: makeRowText)
  private var labels = Pool<UILabel>(make: UILabel.init)
  private var symbols = Pool<UIImageView>(make: UIImageView.init)
  private var shapes = Pool<UIView>(make: UIView.init)
  private var buttons = Pool<RowButton>(make: RowButton.init)
  /// The views of the drawing, with their frames, in the order the drawing gives.
  private var shown: [(UIView, CGRect)] = []

  override init(frame: CGRect) {
    super.init(frame: frame)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func show(_ drawing: RowDrawing) {
    for pool in [texts.all, labels.all, symbols.all, shapes.all, buttons.all] as [[UIView]] { pool.forEach { $0.isHidden = true } }
    texts.reset(); labels.reset(); symbols.reset(); shapes.reset(); buttons.reset()
    shown = drawing.pieces.map { placed in
      let view = view(for: placed.piece)
      view.alpha = placed.alpha
      view.accessibilityIdentifier = placed.id
      // A part that a button or the whole row speaks for is no element: VoiceOver and the e2e snapshot see it once.
      view.isAccessibilityElement = placed.speaks && (view is UILabel || view is UITextView)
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

  private func view(for piece: Piece) -> UIView {
    switch piece {
    case .text(let text):
      let view = texts.take(in: contentView)
      view.attributedText = text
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
      return shape(fill: color, radius: radius, edge: nil)
    case .edge(let color, let radius):
      return shape(fill: .clear, radius: radius, edge: color)
    case .rule(let color):
      return shape(fill: color, radius: 0, edge: nil)
    }
  }

  private func shape(fill: UIColor, radius: CGFloat, edge: UIColor?) -> UIView {
    let view = shapes.take(in: contentView)
    view.backgroundColor = fill
    view.layer.cornerRadius = radius
    view.layer.borderWidth = edge == nil ? 0 : 1 / UIScreen.main.scale
    view.layer.borderColor = edge?.cgColor
    return view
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
