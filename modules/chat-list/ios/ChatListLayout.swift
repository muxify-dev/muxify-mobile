import UIKit

/// The one-column layout of the native Chat View list (ADR 0072). It stacks the rows from the top,
/// oldest first, and measures each row for the column's width in the layout pass, through `measure`.
/// A cell never sizes itself later, so the only height changes are the ones that `ChatListView`
/// sees and holds the place for (`PlaceRule`).
final class ChatListLayout: UICollectionViewLayout {
  /// The widest the rows run: on an iPad they sit in a centred column, with the rest as insets.
  static let readingColumn: CGFloat = 720
  /// The space above the first row and below the last.
  static let padding: CGFloat = 8

  /// The height of the row at an index, for a column width.
  var measure: ((Int, CGFloat) -> CGFloat)?
  /// The keys of the rows, oldest first. Set it with `rowsChanged`.
  private(set) var keys: [String] = []

  private var frames: [CGRect] = []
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
    ListShape(rows: zip(keys, frames).map { RowSpan(key: $0, top: Double($1.minY), height: Double($1.height)) },
              content: Double(contentHeight), viewport: Double(viewport))
  }

  override func prepare() {
    super.prepare()
    guard let width = collectionView?.bounds.width, dirty || width != measuredWidth else { return }
    let side = max(0, (width - Self.readingColumn) / 2)
    let column = width - 2 * side
    var y = Self.padding
    frames = keys.indices.map { index in
      let height = measure?(index, column) ?? 0
      defer { y += height }
      return CGRect(x: side, y: y, width: column, height: height)
    }
    contentHeight = keys.isEmpty ? 0 : y + Self.padding
    measuredWidth = width
    dirty = false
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

  override func shouldInvalidateLayout(forBoundsChange newBounds: CGRect) -> Bool {
    newBounds.width != measuredWidth
  }

  private func attributes(_ index: Int) -> UICollectionViewLayoutAttributes {
    let attributes = UICollectionViewLayoutAttributes(forCellWith: IndexPath(item: index, section: 0))
    attributes.frame = frames[index]
    return attributes
  }
}
