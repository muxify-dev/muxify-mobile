import UIKit

/// The one-column layout of the native Chat View list (ADR 0072). It stacks the rows from below the bar,
/// oldest first, and measures each row for the column's width in the layout pass, through `measure`.
/// The Bottom Slot comes after the last row, as high as `slotHeight`. A cell never sizes itself
/// later, so the only height changes are the ones that `ChatListView` sees and holds the place for
/// (`PlaceRule`).
final class ChatListLayout: UICollectionViewLayout {
  /// The widest the rows run: on an iPad they sit in a centred column, with the rest as insets.
  static let readingColumn: CGFloat = 720
  /// The space above the first row. The Bottom Slot holds the space below the last.
  static let padding: CGFloat = 8

  /// The height of the glass bar over the list (ADR 0097). The list runs under the bar, and the first row starts
  /// below it.
  var topInset: CGFloat = 0 {
    didSet {
      guard topInset != oldValue else { return }
      dirty = true
      invalidateLayout()
    }
  }
  /// The height of the row at an index, for a column width.
  var measure: ((Int, CGFloat) -> CGFloat)?
  /// The keys of the rows, oldest first. Set it with `rowsChanged`.
  private(set) var keys: [String] = []
  /// The height of the Bottom Slot's React Native views. The layout places them, and they size themselves.
  var slotHeight: CGFloat = 0 {
    didSet { if slotHeight != oldValue { invalidateLayout() } }
  }
  /// Where the last layout pass put the Bottom Slot, in the content.
  private(set) var slotFrame = CGRect.zero

  private var frames: [CGRect] = []
  private var rowsEnd: CGFloat = 0
  private var contentHeight: CGFloat = 0
  private var measuredWidth: CGFloat = -1
  private var dirty = true

  func rowsChanged(_ keys: [String]) {
    self.keys = keys
    dirty = true
    invalidateLayout()
  }

  /// The rows as the last layout pass placed them, for the place rules.
  func shape(viewport: CGFloat) -> ListShape {
    var rows = zip(keys, frames).map { RowSpan(key: $0, top: Double($1.minY), height: Double($1.height)) }
    if slotFrame.height > 0 { rows.append(RowSpan(key: ListShape.slotKey, top: Double(slotFrame.minY), height: Double(slotFrame.height))) }
    return ListShape(rows: rows, content: Double(contentHeight), viewport: Double(viewport))
  }

  override func prepare() {
    super.prepare()
    guard let bounds = collectionView?.bounds else { return }
    if dirty || bounds.width != measuredWidth {
      let side = max(0, (bounds.width - Self.readingColumn) / 2)
      let column = bounds.width - 2 * side
      var y = topInset + Self.padding
      frames = keys.indices.map { index in
        let height = measure?(index, column) ?? 0
        defer { y += height }
        return CGRect(x: side, y: y, width: column, height: height)
      }
      rowsEnd = keys.isEmpty ? 0 : y
      measuredWidth = bounds.width
      dirty = false
    }
    // The slot takes the whole width: its React Native views keep to the reading column themselves.
    let slotTop = PlaceRule.slotTop(after: Double(rowsEnd), height: Double(slotHeight), viewport: Double(bounds.height))
    slotFrame = CGRect(x: 0, y: CGFloat(slotTop), width: bounds.width, height: slotHeight)
    contentHeight = slotFrame.maxY
  }

  override var collectionViewContentSize: CGSize {
    CGSize(width: collectionView?.bounds.width ?? 0, height: contentHeight)
  }

  override func layoutAttributesForElements(in rect: CGRect) -> [UICollectionViewLayoutAttributes]? {
    var low = 0
    var high = frames.count
    while low < high {
      let mid = (low + high) / 2
      if frames[mid].maxY > rect.minY { high = mid } else { low = mid + 1 }
    }
    var listed: [UICollectionViewLayoutAttributes] = []
    var index = low
    while index < frames.count, frames[index].minY < rect.maxY {
      listed.append(attributes(index))
      index += 1
    }
    return listed
  }

  override func layoutAttributesForItem(at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
    indexPath.item < frames.count ? attributes(indexPath.item) : nil
  }

  /// A new height moves the slot of a view that the rows do not fill, and a new width measures the rows again.
  override func shouldInvalidateLayout(forBoundsChange newBounds: CGRect) -> Bool {
    newBounds.size != collectionView?.bounds.size
  }

  private func attributes(_ index: Int) -> UICollectionViewLayoutAttributes {
    let attributes = UICollectionViewLayoutAttributes(forCellWith: IndexPath(item: index, section: 0))
    attributes.frame = frames[index]
    return attributes
  }
}
