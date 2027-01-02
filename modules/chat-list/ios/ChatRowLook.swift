import UIKit

/// The system colours that the rows draw in (ADR 0094).
struct RowPalette: Equatable {
  var foreground: UIColor = .label
  var dim: UIColor = .secondaryLabel
  var grey: UIColor = .systemGray
  var blue: UIColor = .systemBlue
  /// The fill of the user's bubble.
  var accent: UIColor = .systemBlue

  /// The colours of the text in the user's bubble: white on the accent, as in Messages. Its links are white,
  /// and its inline code sits on a white tint, not on grey.
  var onAccent: RowPalette {
    var palette = self
    palette.foreground = .white
    palette.blue = .white
    palette.grey = .white
    return palette
  }
}

/// The fonts of the rows for one text size of the phone (Dynamic Type). At the default size (Large) they are the
/// numbers that the React Native rows had, and `UIFontMetrics` scales them from there, so the rows grow as Mail and
/// Messages do. The words that a user reads (bubbles, answers, code and tool text) follow every size. The one-line
/// parts of a card (its head, the line under a bubble, a marker, Show all) stop at the first accessibility size, as
/// Home's dense rows do, so a card head keeps room for its words.
struct RowType: Equatable {
  let category: UIContentSizeCategory

  let bubble: TextStyle
  let command: TextStyle
  /// The monospaced text of a tool call, a result, a notice and a command's output.
  let mono: TextStyle
  /// A recap: prose a step smaller than an answer.
  let recap: TextStyle
  let line: UIFont
  let name: UIFont
  let summary: UIFont
  let showAll: UIFont

  let paragraph: TextStyle
  let headings: [UIFont]
  let bullet: UIFont
  /// The column of a list item's mark, so "10." fits at every size.
  let bulletWidth: CGFloat
  let code: UIFont
  let cell: UIFont
  let headCell: UIFont

  private let dense: UITraitCollection

  /// The largest size of the one-line parts.
  static let denseCap = UIContentSizeCategory.accessibilityMedium

  init(_ category: UIContentSizeCategory) {
    // A view out of a window has no size yet: it draws at the default until it joins one.
    let category = category == .unspecified ? .large : category
    self.category = category
    let reading = UITraitCollection(preferredContentSizeCategory: category)
    // The first accessibility size is the smallest of them: the larger ones scale the one-line parts no more.
    let dense = UITraitCollection(preferredContentSizeCategory: category.isAccessibilityCategory ? Self.denseCap : category)
    self.dense = dense
    func read(_ font: UIFont) -> UIFont { UIFontMetrics(forTextStyle: .body).scaledFont(for: font, compatibleWith: reading) }
    func readValue(_ value: CGFloat) -> CGFloat { UIFontMetrics(forTextStyle: .body).scaledValue(for: value, compatibleWith: reading) }
    func head(_ font: UIFont, _ style: UIFont.TextStyle) -> UIFont { UIFontMetrics(forTextStyle: style).scaledFont(for: font, compatibleWith: dense) }

    bubble = TextStyle(font: read(.systemFont(ofSize: 16)), lineHeight: readValue(22))
    command = TextStyle(font: read(Self.menlo(14)), lineHeight: readValue(20))
    mono = TextStyle(font: read(Self.menlo(12)), lineHeight: readValue(17))
    recap = TextStyle(font: read(.systemFont(ofSize: 14)), lineHeight: readValue(20))
    line = head(.systemFont(ofSize: 12), .caption1)
    name = head(.systemFont(ofSize: 14, weight: .semibold), .subheadline)
    summary = head(.systemFont(ofSize: 13), .footnote)
    showAll = head(.systemFont(ofSize: 13, weight: .semibold), .footnote)

    paragraph = TextStyle(font: read(.systemFont(ofSize: 16)), lineHeight: readValue(23))
    headings = [24, 21, 18, 16, 15, 15].map { read(.systemFont(ofSize: $0, weight: .bold)) }
    bullet = read(.systemFont(ofSize: 15))
    bulletWidth = readValue(22)
    code = read(Self.menlo(13))
    cell = read(.systemFont(ofSize: 13))
    headCell = read(.systemFont(ofSize: 13, weight: .bold))
  }

  /// A size of a one-line part, as a symbol's point size or its box, at this text size.
  func headValue(_ value: CGFloat) -> CGFloat {
    UIFontMetrics(forTextStyle: .caption1).scaledValue(for: value, compatibleWith: dense)
  }

  static func menlo(_ size: CGFloat) -> UIFont { UIFont(name: "Menlo", size: size) ?? .monospacedSystemFont(ofSize: size, weight: .regular) }

  static func == (a: RowType, b: RowType) -> Bool { a.category == b.category }
}

/// What a tap on a part of a row asks JS for. The view adds the row's key.
enum RowAction: Equatable {
  case toggle
  case openThread
  case showAll(entry: Int)
}

/// A label's font, colour and alignment.
struct LabelStyle {
  var font: UIFont
  var color: UIColor
  var align: NSTextAlignment = .natural
}

/// One part of a drawn row.
enum Piece {
  /// A read-only TextKit 2 text view (D6) that the user can select in place (ADR 0052). With `tap`, a single tap on
  /// it acts, and a press that selects does not: the output of a command.
  case text(NSAttributedString, tap: Target? = nil)
  /// A label of `lines` lines at most (0: no limit), cut at its end.
  case label(String, LabelStyle, lines: Int)
  case symbol(String, pointSize: CGFloat, color: UIColor)
  /// A filled round rectangle: the bubble of a user row.
  case fill(UIColor, radius: CGFloat)
  /// An edge of `width` points: the hairline of a card, or the frame of a table.
  case edge(UIColor, radius: CGFloat, width: CGFloat)
  case rule(UIColor)
  /// The Copy button of a code block. The cell copies the code itself, and shows a check for a moment.
  case copy(String, UIColor)
}

/// A text's font, line height, colour and alignment. With no `lineHeight`, the font's own.
struct TextStyle {
  var font: UIFont
  var lineHeight: CGFloat?
  var spacing: CGFloat = 0
  var color: UIColor?
  var align: NSTextAlignment = .natural
}

/// The attributes of a link run. `chatLink` is the link as JS sent it: a tap sends it in the `link` event.
/// `chatLinkLocal` is set on a link to a Host-only address, whose menu has Open in Safari off.
extension NSAttributedString.Key {
  static let chatLink = NSAttributedString.Key("muxifyChatLink")
  static let chatLinkLocal = NSAttributedString.Key("muxifyChatLinkLocal")
}

struct Placed {
  var rect: CGRect
  var piece: Piece
  var alpha: CGFloat = 1
  /// The row's testID, as the accessibility identifier that the e2e suites read.
  var id: String?
  /// False for a part that a `Target` speaks for, as a React Native button speaks for its children.
  var speaks = true
}

/// A part of a row that acts on a tap. It is a button for VoiceOver and the e2e suites.
struct Target {
  var rect: CGRect
  var action: RowAction
  var label: String
  var id: String?
  /// Whether the row is open, for a target that opens and folds it.
  var expanded: Bool?
}

/// A row as its cell draws it, for one width. The layout measures a row by its `height`, and the cell draws
/// the same value, so a cell is never another height than the layout gave it.
struct RowDrawing {
  var height: CGFloat = 0
  var pieces: [Placed] = []
  var targets: [Target] = []
  /// The testID of the row's outer view.
  var id: String?
  /// The words VoiceOver says for the whole row, for a row that speaks as one element.
  var label: String?
}

/// How each kind of row looks, with the numbers that the React Native rows had before ADR 0073, in the fonts of `RowType`.
/// Every word comes from JS (the Row Contract), except the names of the SF Symbols and "running" of a tool
/// that has no size yet. `MarkdownLook` draws an answer's blocks.
enum RowLook {
  static let pendingAlpha: CGFloat = 0.55

  private static let lanePadding = UIEdgeInsets(top: 6, left: 12, bottom: 6, right: 12)
  private static let bubblePadding = UIEdgeInsets(top: 9, left: 14, bottom: 9, right: 14)
  private static let bubbleRadius: CGFloat = 18
  private static let bubbleShare: CGFloat = 0.85
  private static let bubbleGap: CGFloat = 4
  private static let assistantPadding = UIEdgeInsets(top: 6, left: 14, bottom: 6, right: 14)
  private static let markerPadding = UIEdgeInsets(top: 10, left: 16, bottom: 10, right: 16)
  private static let markerGap: CGFloat = 10
  private static let pendingLineGap: CGFloat = 3
  private static let pendingLineInset: CGFloat = 4
  private static let outputPadding = UIEdgeInsets(top: 2, left: 16, bottom: 2, right: 16)
  /// A card: 12 points from the sides and 3 from its neighbours, with a 10 by 8 padding.
  private static let cardMargin = UIEdgeInsets(top: 3, left: 12, bottom: 3, right: 12)
  private static let nestedLeft: CGFloat = 28
  private static let cardPadding = UIEdgeInsets(top: 8, left: 10, bottom: 8, right: 10)
  private static let cardRadius: CGFloat = 10
  private static let headGap: CGFloat = 6
  private static let bodyGap: CGFloat = 8
  private static let liveGap: CGFloat = 4
  private static let liveIndent: CGFloat = 20
  private static let showAllPadding: CGFloat = 2
  private static let showAllSlop: CGFloat = 8

  static func drawing(for content: RowContent, width: CGFloat, palette: RowPalette, type: RowType) -> RowDrawing {
    var d = RowDrawing()
    switch content {
    case .user(let user):
      bubble(&d, attributed(user.text, type.bubble, palette: palette.onAccent), showAll: user.showAll, width: width, palette: palette, type: type)
    case .command(let command):
      d.id = "chat-command"
      bubble(&d, attributed(command.text, type.command, palette: palette.onAccent), showAll: command.showAll, width: width,
             palette: palette, type: type)
    case .pending(let pending):
      d.id = "chat-pending"
      bubble(&d, attributed([Span(text: pending.text)], type.bubble, palette: palette.onAccent), showAll: nil, width: width,
             palette: palette, type: type,
             line: pending.line, alpha: pendingAlpha)
    case .assistant(let assistant):
      let inner = width - assistantPadding.left - assistantPadding.right
      var y = MarkdownLook.place(assistant.blocks, x: assistantPadding.left, y: assistantPadding.top, width: inner, in: &d, palette: palette,
                                type: type)
      if let showAll = assistant.showAll {
        y += bubbleGap
        y = place(showAll, x: assistantPadding.left, y: y, width: inner, in: &d, palette: palette, type: type)
      }
      d.height = y + assistantPadding.bottom
    case .marker(let line), .turn(let line):
      marker(&d, line.text, width: width, palette: palette, type: type)
    case .commandOutput(let output):
      commandOutput(&d, output, width: width, palette: palette, type: type)
    case .tool(let tool):
      let name = Head.Item.label(tool.name, LabelStyle(font: type.name, color: palette.foreground), .keep)
      let summary = tool.summary.isEmpty ? nil : Head.Item.label(tool.summary, LabelStyle(font: type.summary, color: palette.dim), .fill)
      let size = Head.Item.label(tool.size ?? "running", LabelStyle(font: type.line, color: palette.dim), .push)
      let head = Head(items: [chevron(tool.open, palette, type), name, summary, size].compactMap { $0 })
      let label = "\(tool.name) \(tool.summary), \(tool.size ?? "running")"
      card(&d, width: width, left: tool.nested ? nestedLeft : cardMargin.left, palette: palette) { y, inner, d in
        let headRect = head.place(at: CGPoint(x: inner.minX, y: y), width: inner.width, in: &d)
        d.targets.append(Target(rect: headRect, action: .toggle, label: label, expanded: tool.open))
        var y = headRect.maxY
        guard tool.open else { return y }
        y += bodyGap
        var first = true
        for (part, color) in [(tool.call, palette.dim), (tool.result, palette.foreground)] {
          guard let part else { continue }
          if !first { y += bodyGap }
          first = false
          y = place(part, color: color, x: inner.minX, y: y, width: inner.width, in: &d, palette: palette, type: type)
        }
        return y
      }
    case .toolGroup(let group):
      let title = Head.Item.label(group.title, LabelStyle(font: type.name, color: palette.foreground), .shrink)
      let detail = Head.Item.label(group.detail, LabelStyle(font: type.summary, color: palette.dim), .fill)
      let head = Head(items: [chevron(group.open, palette, type), title] + (group.detail.isEmpty ? [] : [detail]))
      let label = group.detail.isEmpty ? group.title : "\(group.title), \(group.detail)"
      card(&d, width: width, left: cardMargin.left, palette: palette) { y, inner, d in
        let headRect = head.place(at: CGPoint(x: inner.minX, y: y), width: inner.width, in: &d)
        d.targets.append(Target(rect: headRect, action: .toggle, label: label, id: "chat-tool-group", expanded: group.open))
        return headRect.maxY
      }
    case .notice(let notice):
      d.id = "chat-notice"
      let symbol: Head.Item
      let box = CGSize(width: type.headValue(14), height: type.headValue(12))
      switch notice.mark {
      case .completed: symbol = .symbol("checkmark.circle", pointSize: type.headValue(12), box: box, palette.dim)
      case .failed: symbol = .symbol("xmark.circle", pointSize: type.headValue(12), box: box, palette.dim)
      case .other: symbol = .symbol("circle.fill", pointSize: type.headValue(6), box: box, palette.dim)
      }
      let canOpen = notice.open != nil
      let summary = Head.Item.label(notice.summary, LabelStyle(font: type.summary, color: palette.dim), .fill, speaks: !canOpen)
      let usage = notice.usage.isEmpty ? nil : Head.Item.label(notice.usage, LabelStyle(font: type.line, color: palette.dim), .push, speaks: false)
      let head = Head(items: [symbol, summary, usage, notice.open.map { chevron($0, palette, type) }].compactMap { $0 })
      card(&d, width: width, left: cardMargin.left, palette: palette) { y, inner, d in
        let headRect = head.place(at: CGPoint(x: inner.minX, y: y), width: inner.width, in: &d)
        var y = headRect.maxY
        guard let open = notice.open else { return y }
        let label = notice.usage.isEmpty ? notice.summary : "\(notice.summary), \(notice.usage)"
        d.targets.append(Target(rect: headRect, action: .toggle, label: label, expanded: open))
        guard open, let body = notice.body else { return y }
        y += bodyGap
        return place(body, color: palette.foreground, x: inner.minX, y: y, width: inner.width, in: &d, palette: palette, type: type)
      }
    case .recap(let recap):
      d.id = "chat-recap"
      let inner = width - assistantPadding.left - assistantPadding.right
      var style = type.recap
      style.color = palette.dim
      let text = attributed(recap.text, style, palette: palette)
      let rect = CGRect(x: assistantPadding.left, y: assistantPadding.top, width: inner,
                        height: TextMeasure.fit(text, maxWidth: inner, fill: true).height)
      d.pieces.append(Placed(rect: rect, piece: .text(text)))
      var y = rect.maxY
      if let showAll = recap.showAll {
        y = place(showAll, x: rect.minX, y: y + bubbleGap, width: inner, in: &d, palette: palette, type: type)
      }
      d.height = y + assistantPadding.bottom
    case .thread(let thread):
      let items: [Head.Item?] = [
        .symbol("person.2", pointSize: type.headValue(11), box: CGSize(width: type.headValue(14), height: type.headValue(12)), palette.dim),
        .label(thread.name, LabelStyle(font: type.name, color: palette.foreground), .shrink),
        thread.title.isEmpty ? nil : .label(thread.title, LabelStyle(font: type.summary, color: palette.dim), .fill),
        thread.trail.isEmpty ? nil : .label(thread.trail, LabelStyle(font: type.line, color: palette.dim), .keep),
        .symbol("chevron.right", pointSize: type.headValue(11), box: CGSize(width: type.headValue(12), height: type.headValue(12)), palette.dim),
      ]
      let head = Head(items: items.compactMap { $0 })
      let label = [thread.name, thread.title, thread.trail, thread.live ?? ""].filter { !$0.isEmpty }.joined(separator: ", ")
      card(&d, width: width, left: cardMargin.left, palette: palette) { y, inner, d in
        var y = head.place(at: CGPoint(x: inner.minX, y: y), width: inner.width, in: &d).maxY
        if let live = thread.live, !live.isEmpty {
          let style = LabelStyle(font: type.line, color: palette.dim)
          let size = TextMeasure.label(live, font: style.font, maxWidth: inner.width - liveIndent, lines: 1)
          y += liveGap
          d.pieces.append(Placed(rect: CGRect(x: inner.minX + liveIndent, y: y, width: inner.width - liveIndent, height: size.height),
                                 piece: .label(live, style, lines: 1), id: "chat-thread-live", speaks: false))
          y += size.height
        }
        return y
      }
      // The whole card opens the thread.
      if let edge = d.pieces.first(where: { if case .edge = $0.piece { return true } else { return false } }) {
        d.targets.append(Target(rect: edge.rect, action: .openThread, label: label, id: "chat-thread-row"))
      }
    }
    return d
  }

  // MARK: Kinds

  /// A user, command or pending bubble at the right of its lane, no wider than 85% of it.
  private static func bubble(_ d: inout RowDrawing, _ text: NSAttributedString, showAll: ShowAll?, width: CGFloat, palette: RowPalette,
                             type: RowType, line: String? = nil, alpha: CGFloat = 1) {
    let lane = width - lanePadding.left - lanePadding.right
    let most = lane * bubbleShare - bubblePadding.left - bubblePadding.right
    let size = TextMeasure.fit(text, maxWidth: most)
    let showAllSize = showAll.map { TextMeasure.label($0.label, font: type.showAll, maxWidth: most, lines: 1) }
    let inner = max(size.width, showAllSize?.width ?? 0)
    let innerHeight = size.height + (showAllSize.map { bubbleGap + $0.height + 2 * showAllPadding } ?? 0)
    let bubble = CGRect(x: width - lanePadding.right - inner - bubblePadding.left - bubblePadding.right, y: lanePadding.top,
                        width: inner + bubblePadding.left + bubblePadding.right, height: innerHeight + bubblePadding.top + bubblePadding.bottom)
    d.pieces.append(Placed(rect: bubble, piece: .fill(palette.accent, radius: bubbleRadius), alpha: alpha, speaks: false))
    let body = CGRect(x: bubble.minX + bubblePadding.left, y: bubble.minY + bubblePadding.top, width: size.width, height: size.height)
    d.pieces.append(Placed(rect: body, piece: .text(text), alpha: alpha))
    if let showAll { _ = place(showAll, x: body.minX, y: body.maxY + bubbleGap, width: inner, in: &d, palette: palette.onAccent, type: type) }
    var bottom = bubble.maxY
    if let line {
      let lineSize = TextMeasure.label(line, font: type.line, maxWidth: lane)
      d.pieces.append(Placed(rect: CGRect(x: width - lanePadding.right - pendingLineInset - lineSize.width, y: bottom + pendingLineGap,
                                          width: lineSize.width, height: lineSize.height),
                             piece: .label(line, LabelStyle(font: type.line, color: palette.dim, align: .right), lines: 0), id: "chat-pending-line"))
      bottom += pendingLineGap + lineSize.height
    }
    d.height = bottom + lanePadding.bottom
  }

  private static func marker(_ d: inout RowDrawing, _ words: String, width: CGFloat, palette: RowPalette, type: RowType) {
    let most = width - markerPadding.left - markerPadding.right
    let size = TextMeasure.label(words, font: type.line, maxWidth: most)
    let label = CGRect(x: (width - size.width) / 2, y: markerPadding.top, width: size.width, height: size.height)
    let hairline = 1 / UIScreen.main.scale
    let y = label.midY - hairline / 2
    let rule = palette.grey.withAlphaComponent(0.4)
    d.pieces.append(Placed(rect: CGRect(x: markerPadding.left, y: y, width: max(0, label.minX - markerGap - markerPadding.left), height: hairline),
                           piece: .rule(rule)))
    d.pieces.append(Placed(rect: CGRect(x: label.maxX + markerGap, y: y, width: max(0, width - markerPadding.right - label.maxX - markerGap), height: hairline),
                           piece: .rule(rule)))
    d.pieces.append(Placed(rect: label, piece: .label(words, LabelStyle(font: type.line, color: palette.dim, align: .center), lines: 0), speaks: false))
    d.label = words
    d.height = size.height + markerPadding.top + markerPadding.bottom
  }

  /// A command's output at the right of its lane, in at most 85% of it. A tap opens or folds an output with more lines.
  private static func commandOutput(_ d: inout RowDrawing, _ output: CommandOutputContent, width: CGFloat, palette: RowPalette, type: RowType) {
    d.id = "chat-command-output"
    let lane = width - outputPadding.left - outputPadding.right
    var style = type.mono
    style.color = palette.dim
    style.align = .right
    let text = attributed(output.text, style, palette: palette)
    let size = TextMeasure.fit(text, maxWidth: lane * bubbleShare)
    let rect = CGRect(x: width - outputPadding.right - size.width, y: outputPadding.top, width: size.width, height: size.height)
    // The text stays selectable, so a tap on the text itself opens or folds it.
    let tap = output.open.map { Target(rect: rect, action: .toggle, label: "Command output", expanded: $0) }
    d.pieces.append(Placed(rect: rect, piece: .text(text, tap: tap)))
    var y = rect.maxY
    if let showAll = output.showAll { y = place(showAll, x: outputPadding.left, y: y, width: lane, in: &d, palette: palette, type: type) }
    d.height = y + outputPadding.bottom
  }

  /// A card with its hairline edge. `body` places the card's parts from a top inside the padding and gives their bottom.
  private static func card(_ d: inout RowDrawing, width: CGFloat, left: CGFloat, palette: RowPalette,
                           body: (CGFloat, CGRect, inout RowDrawing) -> CGFloat) {
    let edge = CGRect(x: left, y: cardMargin.top, width: max(0, width - left - cardMargin.right), height: 0)
    // Not `edge.inset(by:)`: a rect of height 0 inset at the top has a negative height, and its `minY` is the edge's.
    let inner = CGRect(x: edge.minX + cardPadding.left, y: edge.minY + cardPadding.top,
                       width: max(0, edge.width - cardPadding.left - cardPadding.right), height: 0)
    var parts = RowDrawing()
    let bottom = body(inner.minY, inner, &parts)
    let card = CGRect(x: edge.minX, y: edge.minY, width: edge.width, height: bottom + cardPadding.bottom - edge.minY)
    d.pieces.append(Placed(rect: card, piece: .edge(palette.grey.withAlphaComponent(0x55 / 255.0), radius: cardRadius, width: 1 / UIScreen.main.scale),
                           speaks: false))
    d.pieces += parts.pieces
    d.targets += parts.targets
    d.height = card.maxY + cardMargin.bottom
  }

  // MARK: Parts

  private static func chevron(_ open: Bool, _ palette: RowPalette, _ type: RowType) -> Head.Item {
    .symbol(open ? "chevron.down" : "chevron.right", pointSize: type.headValue(11), box: CGSize(width: type.headValue(12), height: type.headValue(12)),
            palette.dim)
  }

  /// "Show all · 12 KB" from `y`, at the left: a button with 8 points of slop. Gives its bottom.
  private static func place(_ showAll: ShowAll, x: CGFloat, y: CGFloat, width: CGFloat, in d: inout RowDrawing, palette: RowPalette,
                            type: RowType) -> CGFloat {
    let size = TextMeasure.label(showAll.label, font: type.showAll, maxWidth: width, lines: 1)
    let rect = CGRect(x: x, y: y + showAllPadding, width: size.width, height: size.height)
    d.pieces.append(Placed(rect: rect, piece: .label(showAll.label, LabelStyle(font: type.showAll, color: palette.foreground), lines: 1), speaks: false))
    d.targets.append(Target(rect: rect.insetBy(dx: -showAllSlop, dy: -showAllSlop), action: .showAll(entry: showAll.entry),
                            label: showAll.label, id: "chat-show-all"))
    return rect.maxY + showAllPadding
  }

  /// The text of a tool call, a result or a notice, in monospace, and its Show all. Gives its bottom.
  private static func place(_ part: Part, color: UIColor, x: CGFloat, y: CGFloat, width: CGFloat, in d: inout RowDrawing,
                            palette: RowPalette, type: RowType) -> CGFloat {
    var style = type.mono
    style.color = color
    let text = attributed(part.text, style, palette: palette)
    let height = TextMeasure.fit(text, maxWidth: width, fill: true).height
    d.pieces.append(Placed(rect: CGRect(x: x, y: y, width: width, height: height), piece: .text(text)))
    guard let showAll = part.showAll else { return y + height }
    return place(showAll, x: x, y: y + height + bodyGap, width: width, in: &d, palette: palette, type: type)
  }

  /// The spans in `style`, with their marks: bold and italic as the font's traits, code in Menlo on the code
  /// colour, strike, and a link in blue with a line under it, as `ChatMarkdown` and `LinkedText` draw them.
  static func attributed(_ spans: [Span], _ style: TextStyle, palette: RowPalette) -> NSAttributedString {
    let paragraph = NSMutableParagraphStyle()
    if let lineHeight = style.lineHeight {
      paragraph.minimumLineHeight = lineHeight
      paragraph.maximumLineHeight = lineHeight
    }
    paragraph.paragraphSpacing = style.spacing
    paragraph.alignment = style.align
    let out = NSMutableAttributedString()
    for span in spans {
      var font = style.font
      if span.marks.contains(.code) { font = RowType.menlo(font.pointSize) }
      var traits = font.fontDescriptor.symbolicTraits
      if span.marks.contains(.bold) { traits.insert(.traitBold) }
      if span.marks.contains(.italic) { traits.insert(.traitItalic) }
      if traits != font.fontDescriptor.symbolicTraits, let descriptor = font.fontDescriptor.withSymbolicTraits(traits) {
        font = UIFont(descriptor: descriptor, size: font.pointSize)
      }
      var attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: style.color ?? palette.foreground, .paragraphStyle: paragraph]
      if let lineHeight = style.lineHeight { attributes[.baselineOffset] = (lineHeight - font.lineHeight) / 4 }
      if span.marks.contains(.code) { attributes[.backgroundColor] = palette.grey.withAlphaComponent(0x30 / 255.0) }
      if span.marks.contains(.strike) { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
      if let link = span.link {
        attributes[.chatLink] = link
        if span.local { attributes[.chatLinkLocal] = true }
        // UIKit finds and opens a run by `.link`. The cell sends the tap to JS, which opens the link with
        // the handler of ADR 0061, so a URL that Foundation cannot read still opens.
        attributes[.link] = URL(string: link) ?? URL(string: "muxify-link:")!
        attributes[.foregroundColor] = palette.blue
        attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue
      }
      out.append(NSAttributedString(string: span.text, attributes: attributes))
    }
    return out
  }
}

/// The one line at the top of a card, laid out as a flex row: items in a row, centred
/// on the line, 6 points apart.
private struct Head {
  enum Flex {
    /// Its own width, never less (`flexShrink: 0`).
    case keep
    /// Its own width, or less when the line is full (`flexShrink: 1`).
    case shrink
    /// The width the others leave (`flex: 1`).
    case fill
    /// Its own width, at the end of the line (`marginLeft: 'auto'`).
    case push
  }

  enum Item {
    case symbol(String, pointSize: CGFloat, box: CGSize, UIColor)
    case label(String, LabelStyle, Flex, speaks: Bool = false)
  }

  let items: [Item]

  /// Places the items on one line from `origin`, and gives the line's frame.
  func place(at origin: CGPoint, width: CGFloat, in d: inout RowDrawing) -> CGRect {
    let sizes = items.map { item -> CGSize in
      switch item {
      case .symbol(_, _, let box, _): return box
      case .label(let text, let style, _, _): return TextMeasure.label(text, font: style.font, maxWidth: .greatestFiniteMagnitude, lines: 1)
      }
    }
    let flexes = items.map { item -> Flex in
      if case .label(_, _, let flex, _) = item { return flex }
      return .keep
    }
    var widths = zip(sizes, flexes).map { $1 == .fill ? 0 : $0.width }
    let spare = width - widths.reduce(0, +) - Head.gap * CGFloat(max(0, items.count - 1))
    let fills = flexes.filter { $0 == .fill }.count
    var push: CGFloat = 0
    if spare >= 0 {
      if fills > 0 {
        for i in widths.indices where flexes[i] == .fill { widths[i] = spare / CGFloat(fills) }
      } else {
        push = spare
      }
    } else {
      // The line is full: the items that may shrink give the points, in proportion to their widths.
      let shrinking = widths.indices.filter { flexes[$0] == .shrink }
      let total = shrinking.map { widths[$0] }.reduce(0, +)
      for i in shrinking where total > 0 { widths[i] = max(0, widths[i] + spare * widths[i] / total) }
    }
    let height = sizes.map(\.height).max() ?? 0
    var x = origin.x
    let end = origin.x + width
    for (i, item) in items.enumerated() {
      if flexes[i] == .push { x += push }
      let w = min(widths[i], max(0, end - x))
      let rect = CGRect(x: x, y: origin.y + (height - sizes[i].height) / 2, width: w, height: sizes[i].height)
      switch item {
      case .symbol(let name, let pointSize, _, let color):
        d.pieces.append(Placed(rect: rect, piece: .symbol(name, pointSize: pointSize, color: color), speaks: false))
      case .label(let text, let style, _, let speaks):
        d.pieces.append(Placed(rect: rect, piece: .label(text, style, lines: 1), speaks: speaks))
      }
      x += w + Head.gap
    }
    return CGRect(x: origin.x, y: origin.y, width: width, height: height)
  }

  static let gap: CGFloat = 6
}

/// Measures text with the same kind of view that draws it: a TextKit 2 `UITextView` with no insets, or a `UILabel`.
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

  /// The size of a label of at most `lines` lines (0: no limit) no wider than `maxWidth`.
  static func label(_ text: String, font: UIFont, maxWidth: CGFloat, lines: Int = 0) -> CGSize {
    labelSizer.font = font
    labelSizer.numberOfLines = lines
    labelSizer.text = text
    let size = labelSizer.sizeThatFits(CGSize(width: max(1, maxWidth), height: .greatestFiniteMagnitude))
    return CGSize(width: min(ceil(size.width), maxWidth), height: ceil(size.height))
  }
}

/// The read-only text of a row: TextKit 2, no insets and no scroll, so its height is its text's (D6). The sizer
/// and the cells make it the same way. Never read its `layoutManager`: that turns the view to TextKit 1.
func makeRowText<View: UITextView>(_ kind: View.Type = UITextView.self) -> View {
  let view = View(usingTextLayoutManager: true)
  view.isEditable = false
  view.isSelectable = true
  view.isScrollEnabled = false
  view.backgroundColor = .clear
  view.textContainerInset = .zero
  view.textContainer.lineFragmentPadding = 0
  // The runs carry their own colour and line: UIKit adds none.
  view.linkTextAttributes = [:]
  return view
}
