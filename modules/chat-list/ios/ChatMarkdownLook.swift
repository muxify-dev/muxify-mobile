import UIKit

/// How an answer's blocks look (D1): the numbers of `src/components/chat-markdown.tsx`, so an answer in a row and
/// an Approval card's text look alike. Each block places its parts in a column and gives its bottom, so the row's height is known in
/// the layout pass. Each paragraph, heading, table cell and code block is a text view of its own, as in
/// ADR 0052: a selection stays inside one of them.
enum MarkdownLook {
  private static let paragraphLine: CGFloat = 23
  private static let paragraph = TextStyle(font: .systemFont(ofSize: 16), lineHeight: paragraphLine)
  private static let headingSizes: [CGFloat] = [24, 21, 18, 16, 15, 15]
  private static let bulletFont = UIFont.systemFont(ofSize: 15)
  private static let codeFont = UIFont(name: "Menlo", size: 13) ?? .monospacedSystemFont(ofSize: 13, weight: .regular)
  private static let cellFont = UIFont.systemFont(ofSize: 13)

  private static let blockGap: CGFloat = 6
  private static let headingGap: CGFloat = 8
  private static let ruleGap: CGFloat = 8
  private static let bulletWidth: CGFloat = 22
  private static let quoteBar: CGFloat = 3
  private static let quoteIndent: CGFloat = 8
  private static let codePadding: CGFloat = 8
  private static let codeRadius: CGFloat = 6
  private static let copySize: CGFloat = 14
  private static let copyGap: CGFloat = 8
  private static let cellPadding: CGFloat = 4
  private static let tableLine: CGFloat = 1

  /// Places `blocks` from `y` in the column from `x` of `width`, and gives their bottom. In a list item the first
  /// block has no gap above it, as a tight item's text has none.
  static func place(_ blocks: [Block], x: CGFloat, y: CGFloat, width: CGFloat, in d: inout RowDrawing, palette: RowPalette,
                    firstGap: Bool = true) -> CGFloat {
    var y = y
    for (i, block) in blocks.enumerated() {
      y = place(block, x: x, y: y, width: width, in: &d, palette: palette, gap: i > 0 || firstGap)
    }
    return y
  }

  private static func place(_ block: Block, x: CGFloat, y: CGFloat, width: CGFloat, in d: inout RowDrawing, palette: RowPalette,
                            gap: Bool) -> CGFloat {
    let border = palette.grey.withAlphaComponent(0x88 / 255.0)
    switch block {
    case .paragraph(let spans):
      return text(RowLook.attributed(spans, paragraph, palette: palette), x: x, y: y + (gap ? blockGap : 0), width: width, in: &d)
    case .heading(let level, let spans):
      let size = headingSizes[min(max(level, 1), 6) - 1]
      let style = TextStyle(font: .systemFont(ofSize: size, weight: .bold))
      return text(RowLook.attributed(spans, style, palette: palette), x: x, y: y + (gap ? headingGap : 0), width: width, in: &d)
    case .list(let ordered, let start, let items):
      var y = y + (gap ? blockGap : 0)
      for (i, item) in items.enumerated() {
        let mark = ordered ? "\(start + i)." : "•"
        let size = TextMeasure.label(mark, font: bulletFont, maxWidth: bulletWidth, lines: 1)
        // The mark sits on the middle of the item's first line, as a paragraph's line is 23 points.
        var lead: CGFloat = 0
        if case .paragraph? = item.first { lead = max(0, (paragraphLine - size.height) / 2) }
        d.pieces.append(Placed(rect: CGRect(x: x, y: y + lead, width: bulletWidth, height: size.height),
                               piece: .label(mark, LabelStyle(font: bulletFont, color: palette.foreground), lines: 1), speaks: false))
        let bottom = place(item, x: x + bulletWidth, y: y, width: width - bulletWidth, in: &d, palette: palette, firstGap: false)
        y = max(bottom, y + lead + size.height)
      }
      return y
    case .quote(let blocks):
      let top = y + (gap ? blockGap : 0)
      let bottom = place(blocks, x: x + quoteBar + quoteIndent, y: top, width: width - quoteBar - quoteIndent, in: &d, palette: palette)
      d.pieces.append(Placed(rect: CGRect(x: x, y: top, width: quoteBar, height: bottom - top), piece: .rule(border)))
      return bottom
    case .code(let code, _):
      return codeBlock(code, x: x, y: y + (gap ? blockGap : 0), width: width, in: &d, palette: palette)
    case .table(let align, let head, let rows):
      return table(align: align, head: head, rows: rows, x: x, y: y + (gap ? blockGap : 0), width: width, border: border, in: &d, palette: palette)
    case .rule:
      let top = y + (gap ? ruleGap : 0)
      d.pieces.append(Placed(rect: CGRect(x: x, y: top, width: width, height: 1), piece: .rule(border)))
      return top + 1
    }
  }

  private static func text(_ text: NSAttributedString, x: CGFloat, y: CGFloat, width: CGFloat, in d: inout RowDrawing) -> CGFloat {
    let height = TextMeasure.fit(text, maxWidth: width, fill: true).height
    d.pieces.append(Placed(rect: CGRect(x: x, y: y, width: width, height: height), piece: .text(text)))
    return y + height
  }

  /// A fenced code block, with the Copy button in a column of its own at the top right, so it never covers the code.
  private static func codeBlock(_ code: String, x: CGFloat, y: CGFloat, width: CGFloat, in d: inout RowDrawing, palette: RowPalette) -> CGFloat {
    let inner = max(1, width - 2 * codePadding - copyGap - copySize)
    let words = RowLook.attributed([Span(text: code)], TextStyle(font: codeFont), palette: palette)
    let height = TextMeasure.fit(words, maxWidth: inner, fill: true).height
    let box = CGRect(x: x, y: y, width: width, height: max(height, copySize) + 2 * codePadding)
    d.pieces.append(Placed(rect: box, piece: .fill(palette.grey.withAlphaComponent(0x30 / 255.0), radius: codeRadius), speaks: false))
    d.pieces.append(Placed(rect: CGRect(x: x + codePadding, y: y + codePadding, width: inner, height: height), piece: .text(words)))
    d.pieces.append(Placed(rect: CGRect(x: box.maxX - codePadding - copySize, y: y + codePadding, width: copySize, height: copySize),
                           piece: .copy(code, palette.dim), id: "code-block-copy"))
    return box.maxY
  }

  /// A table in a 1 point frame: columns of one width, each row as high as its highest cell, a line under each row.
  private static func table(align: [Align?], head: [[Span]], rows: [[[Span]]], x: CGFloat, y: CGFloat, width: CGFloat, border: UIColor,
                            in d: inout RowDrawing, palette: RowPalette) -> CGFloat {
    let columns = max(1, ([head] + rows).map(\.count).max() ?? 1)
    let column = (width - 2 * tableLine) / CGFloat(columns)
    var top = y + tableLine
    for (r, cells) in ([head] + rows).enumerated() {
      let texts = cells.enumerated().map { c, spans -> NSAttributedString in
        let font = r == 0 ? UIFont.systemFont(ofSize: 13, weight: .bold) : cellFont
        let side: NSTextAlignment
        switch c < align.count ? align[c] : nil {
        case .center: side = .center
        case .right: side = .right
        default: side = .left
        }
        return RowLook.attributed(spans, TextStyle(font: font, align: side), palette: palette)
      }
      let inner = max(1, column - 2 * cellPadding)
      let heights = texts.map { TextMeasure.fit($0, maxWidth: inner, fill: true).height }
      let rowHeight = (heights.max() ?? 0) + 2 * cellPadding
      for (c, words) in texts.enumerated() {
        d.pieces.append(Placed(rect: CGRect(x: x + tableLine + CGFloat(c) * column + cellPadding, y: top + cellPadding, width: inner,
                                            height: heights[c]), piece: .text(words)))
      }
      top += rowHeight
      d.pieces.append(Placed(rect: CGRect(x: x + tableLine, y: top, width: width - 2 * tableLine, height: tableLine), piece: .rule(border)))
      top += tableLine
    }
    let frame = CGRect(x: x, y: y, width: width, height: top + tableLine - y)
    d.pieces.append(Placed(rect: frame, piece: .edge(border, radius: 0, width: tableLine), speaks: false))
    return frame.maxY
  }
}
