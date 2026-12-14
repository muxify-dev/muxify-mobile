import UIKit

/// The colours of the terminal Theme that the rows draw in.
struct RowPalette: Equatable {
  var foreground: UIColor = .label
  var dim: UIColor = .secondaryLabel
  var grey: UIColor = .systemGray
}

/// Where each part of a cell goes, for one row at one width. The layout measures a row with it,
/// and the cell draws with the same value, so a cell is never another height than the layout gave it.
struct CellGeometry {
  var height: CGFloat = 0
  /// The user bubble.
  var bubble: CGRect?
  var body: CGRect?
  /// The line under a Pending Message, or the text of a Marker or turn row.
  var line: CGRect?
  /// The hairlines at the two sides of a Marker or turn row.
  var rules: (CGRect, CGRect)?
}

/// How each kind of row looks: the numbers of `src/components/chat-rows.tsx`, so both engines draw a row alike.
/// Stage 1 draws the user, assistant (plain text), pending, Marker and turn rows; JS gives the other kinds
/// to the React Native engine (`src/chat/chat-list-engine.ts`).
enum RowLook {
  static let bodyFont = UIFont.systemFont(ofSize: 16)
  static let lineFont = UIFont.systemFont(ofSize: 12)
  static let bubbleRadius: CGFloat = 18
  static let pendingAlpha: CGFloat = 0.55

  private static let lanePadding = UIEdgeInsets(top: 6, left: 12, bottom: 6, right: 12)
  private static let bubblePadding = UIEdgeInsets(top: 9, left: 14, bottom: 9, right: 14)
  private static let assistantPadding = UIEdgeInsets(top: 6, left: 14, bottom: 6, right: 14)
  private static let markerPadding = UIEdgeInsets(top: 10, left: 16, bottom: 10, right: 16)
  private static let markerGap: CGFloat = 10
  private static let bubbleShare: CGFloat = 0.85
  private static let pendingLineGap: CGFloat = 3
  private static let pendingLineInset: CGFloat = 4

  /// The text of the row's text view, or nil for a row that has none.
  static func body(_ content: RowContent, palette: RowPalette) -> NSAttributedString? {
    switch content {
    case .user(let user): return styled(user.text.map(\.text).joined(), lineHeight: 22, spacing: 0, palette: palette)
    case .pending(let pending): return styled(pending.text, lineHeight: 22, spacing: 0, palette: palette)
    case .assistant(let assistant):
      // D7: plain text until stage 3. JS sends only paragraphs of plain spans here.
      let paragraphs = assistant.blocks.compactMap { block -> String? in
        if case .paragraph(let spans) = block { return spans.map(\.text).joined() }
        return nil
      }
      return styled(paragraphs.joined(separator: "\n"), lineHeight: 23, spacing: 10, palette: palette)
    default: return nil
    }
  }

  /// The small line of the row: the Pending Message's state, or a Marker or turn.
  static func line(_ content: RowContent) -> String? {
    switch content {
    case .pending(let pending): return pending.line
    case .marker(let line), .turn(let line): return line.text
    default: return nil
    }
  }

  static func geometry(for content: RowContent, width: CGFloat, palette: RowPalette) -> CellGeometry {
    var g = CellGeometry()
    switch content {
    case .user, .pending:
      guard let text = body(content, palette: palette) else { return g }
      let lane = width - lanePadding.left - lanePadding.right
      let most = lane * bubbleShare - bubblePadding.left - bubblePadding.right
      let size = TextMeasure.fit(text, maxWidth: most)
      let bubble = CGRect(x: width - lanePadding.right - size.width - bubblePadding.left - bubblePadding.right, y: lanePadding.top,
                          width: size.width + bubblePadding.left + bubblePadding.right, height: size.height + bubblePadding.top + bubblePadding.bottom)
      g.bubble = bubble
      g.body = CGRect(x: bubble.minX + bubblePadding.left, y: bubble.minY + bubblePadding.top, width: size.width, height: size.height)
      var bottom = bubble.maxY
      if let words = line(content) {
        let lineSize = TextMeasure.label(words, font: lineFont, maxWidth: lane)
        g.line = CGRect(x: width - lanePadding.right - pendingLineInset - lineSize.width, y: bottom + pendingLineGap,
                        width: lineSize.width, height: lineSize.height)
        bottom += pendingLineGap + lineSize.height
      }
      g.height = bottom + lanePadding.bottom
    case .assistant:
      guard let text = body(content, palette: palette) else { return g }
      let inner = width - assistantPadding.left - assistantPadding.right
      let height = TextMeasure.fit(text, maxWidth: inner, fill: true).height
      g.body = CGRect(x: assistantPadding.left, y: assistantPadding.top, width: inner, height: height)
      g.height = height + assistantPadding.top + assistantPadding.bottom
    case .marker, .turn:
      guard let words = line(content) else { return g }
      let most = width - markerPadding.left - markerPadding.right
      let size = TextMeasure.label(words, font: lineFont, maxWidth: most)
      let label = CGRect(x: (width - size.width) / 2, y: markerPadding.top, width: size.width, height: size.height)
      let hairline = 1 / UIScreen.main.scale
      let y = label.midY - hairline / 2
      g.line = label
      g.rules = (CGRect(x: markerPadding.left, y: y, width: max(0, label.minX - markerGap - markerPadding.left), height: hairline),
                 CGRect(x: label.maxX + markerGap, y: y, width: max(0, width - markerPadding.right - label.maxX - markerGap), height: hairline))
      g.height = size.height + markerPadding.top + markerPadding.bottom
    default:
      // JS never sends a kind that stage 1 does not draw: such a row takes no height.
      break
    }
    return g
  }

  private static func styled(_ text: String, lineHeight: CGFloat, spacing: CGFloat, palette: RowPalette) -> NSAttributedString {
    let paragraph = NSMutableParagraphStyle()
    paragraph.minimumLineHeight = lineHeight
    paragraph.maximumLineHeight = lineHeight
    paragraph.paragraphSpacing = spacing
    return NSAttributedString(string: text, attributes: [
      .font: bodyFont, .foregroundColor: palette.foreground, .paragraphStyle: paragraph,
      .baselineOffset: (lineHeight - bodyFont.lineHeight) / 4,
    ])
  }
}

/// Measures text with the same kind of view that draws it: a TextKit 2 `UITextView` with no insets.
enum TextMeasure {
  private static let sizer = makeRowText()
  private static let labelSizer = UILabel()

  /// The size of `text` no wider than `maxWidth`. With `fill`, the width is `maxWidth`; else the text's own width.
  static func fit(_ text: NSAttributedString, maxWidth: CGFloat, fill: Bool = false) -> CGSize {
    let most = max(1, maxWidth)
    let width = fill ? most : min(most, ceil(text.boundingRect(with: CGSize(width: most, height: .greatestFiniteMagnitude),
                                                                options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil).width) + 1)
    sizer.attributedText = text
    return CGSize(width: width, height: ceil(sizer.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height))
  }

  static func label(_ text: String, font: UIFont, maxWidth: CGFloat) -> CGSize {
    labelSizer.font = font
    labelSizer.numberOfLines = 0
    labelSizer.text = text
    let size = labelSizer.sizeThatFits(CGSize(width: max(1, maxWidth), height: .greatestFiniteMagnitude))
    return CGSize(width: min(ceil(size.width), maxWidth), height: ceil(size.height))
  }
}

/// The read-only text of a row: TextKit 2, no insets and no scroll, so its height is its text's (D6).
/// Stage 1 takes no touch: selection and links come in stage 3. Never read its `layoutManager`:
/// that turns the view to TextKit 1.
func makeRowText() -> UITextView {
  let view = UITextView(usingTextLayoutManager: true)
  view.isEditable = false
  view.isSelectable = false
  view.isScrollEnabled = false
  view.isUserInteractionEnabled = false
  view.backgroundColor = .clear
  view.textContainerInset = .zero
  view.textContainer.lineFragmentPadding = 0
  return view
}

/// One row of the native Chat View list. Its parts go where `RowLook.geometry` puts them.
final class ChatRowCell: UICollectionViewCell {
  static let reuse = "row"

  private let bubble = UIView()
  private let body = makeRowText()
  private let line = UILabel()
  private let rules = (UIView(), UIView())
  private var geometry = CellGeometry()

  override init(frame: CGRect) {
    super.init(frame: frame)
    bubble.layer.cornerRadius = RowLook.bubbleRadius
    line.font = RowLook.lineFont
    line.numberOfLines = 0
    for view in [bubble, body, line, rules.0, rules.1] { contentView.addSubview(view) }
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func show(_ row: WireRow, geometry: CellGeometry, palette: RowPalette) {
    self.geometry = geometry
    let pending: Bool
    if case .pending = row.content { pending = true } else { pending = false }
    let marker: Bool
    switch row.content {
    case .marker, .turn: marker = true
    default: marker = false
    }
    bubble.backgroundColor = palette.grey.withAlphaComponent(0.25)
    bubble.alpha = pending ? RowLook.pendingAlpha : 1
    body.alpha = pending ? RowLook.pendingAlpha : 1
    body.attributedText = RowLook.body(row.content, palette: palette) ?? NSAttributedString()
    line.text = RowLook.line(row.content)
    line.textColor = palette.dim
    line.textAlignment = marker ? .center : .right
    for rule in [rules.0, rules.1] { rule.backgroundColor = palette.grey.withAlphaComponent(0.4) }
    // The testIDs of the React Native rows, so the e2e suites find a row on either engine.
    accessibilityIdentifier = pending ? "chat-pending" : nil
    line.accessibilityIdentifier = pending ? "chat-pending-line" : nil
    isAccessibilityElement = marker
    accessibilityLabel = marker ? line.text : nil
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    place(bubble, geometry.bubble)
    place(body, geometry.body)
    place(line, geometry.line)
    place(rules.0, geometry.rules?.0)
    place(rules.1, geometry.rules?.1)
  }

  private func place(_ view: UIView, _ frame: CGRect?) {
    view.isHidden = frame == nil
    if let frame { view.frame = frame }
  }
}
