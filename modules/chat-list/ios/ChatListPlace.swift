import Foundation

// The place rules of the native Chat View (ADR 0072) as arithmetic on the row frames.
// The layout gives the frames; these functions give the offset that keeps what the user reads
// still. Foundation only, so `pnpm test:chat-list` proves the rules on the Mac.

/// One row as the layout placed it, in points from the top of the content.
struct RowSpan: Equatable {
  let key: String
  let top: Double
  let height: Double

  var bottom: Double { top + height }
}

/// The list at one moment: its rows oldest first, its content height and the height of the view.
struct ListShape: Equatable {
  var rows: [RowSpan]
  var content: Double
  var viewport: Double

  static let empty = ListShape(rows: [], content: 0, viewport: 0)
  /// The key of the Bottom Slot (D3), which the shape has as its last span while the slot has a height. No row key
  /// starts with a control character. As a span, the slot can be the Anchor Row: a card that the user reads holds
  /// still when a row above it changes.
  static let slotKey = "\u{1}slot"

  var maxOffset: Double { max(0, content - viewport) }

  func clamped(_ offset: Double) -> Double { min(max(0, offset), maxOffset) }
}

/// What the layout did to keep the place, for the Scroll log.
enum PlaceHeld: Equatable {
  /// Rule 1: the newest row stays at the bottom.
  case bottom
  /// Rule 2: the Anchor Row with this key stays where it was on the screen.
  case anchor(String)
  /// No row of the place is left, or there was no row.
  case none
}

struct PlaceMove: Equatable {
  let offset: Double
  let held: PlaceHeld
}

enum PlaceRule {
  /// A list counts as at the bottom within this many points of its end, as the React Native engine does.
  static let atBottomSlop = 48.0

  static func isAtBottom(_ offset: Double, in shape: ListShape) -> Bool {
    offset >= shape.maxOffset - atBottomSlop
  }

  /// The Anchor Row is the first row whose bottom is below the top of the view; `points` is how far
  /// the top of the view is into it.
  static func anchor(at offset: Double, in shape: ListShape) -> SavedPlace? {
    var low = 0
    var high = shape.rows.count
    while low < high {
      let mid = (low + high) / 2
      if shape.rows[mid].bottom > offset { high = mid } else { low = mid + 1 }
    }
    guard low < shape.rows.count else { return nil }
    let row = shape.rows[low]
    return SavedPlace(anchor: row.key, points: offset - row.top)
  }

  /// Rules 1 and 2: the offset after a change from `before` to `after`. At the bottom, the list stays
  /// at the bottom. Scrolled up, the Anchor Row keeps its place on the screen, so a row above it that
  /// comes, goes, grows or shrinks moves the offset by the same height, and a row below it moves nothing.
  /// When the Anchor Row went, the next row after it that stayed holds the place.
  static func move(from before: ListShape, at offset: Double, to after: ListShape) -> PlaceMove {
    if isAtBottom(offset, in: before) { return PlaceMove(offset: after.maxOffset, held: .bottom) }
    guard let place = anchor(at: offset, in: before),
          let start = before.rows.firstIndex(where: { $0.key == place.anchor }) else {
      return PlaceMove(offset: after.clamped(offset), held: .none)
    }
    let tops = Dictionary(after.rows.map { ($0.key, $0.top) }, uniquingKeysWith: { first, _ in first })
    for row in before.rows[start...] {
      guard let top = tops[row.key] else { continue }
      return PlaceMove(offset: after.clamped(top + (offset - row.top)), held: .anchor(row.key))
    }
    return PlaceMove(offset: after.clamped(offset), held: .none)
  }

  /// The list asks for the older page (rule 3) while the top of the view is within one view of the top of the
  /// content, as `onEndReachedThreshold` 1 of the React Native list did.
  static func nearTop(_ offset: Double, in shape: ListShape) -> Bool {
    offset < shape.viewport
  }

  /// The top of the Bottom Slot: after the last row, or lower, so that the slot ends at the bottom of a view that
  /// the rows do not fill. Then the Status row is at the bottom of the screen, as on the React Native list.
  static func slotTop(after rowsEnd: Double, height: Double, viewport: Double) -> Double {
    height > 0 ? max(rowsEnd, viewport - height) : rowsEnd
  }

  /// Rule 4: the offset of a saved place, before the first frame. With no place, or when its row is gone,
  /// the list opens at the bottom.
  static func restore(_ place: SavedPlace?, in shape: ListShape) -> Double {
    guard let place, let row = shape.rows.first(where: { $0.key == place.anchor }) else { return shape.maxOffset }
    return shape.clamped(row.top + place.points)
  }
}
