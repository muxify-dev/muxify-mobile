import ExpoModulesCore
import QuartzCore
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// The native Chat View list (ADR 0072): one `UICollectionView`, not inverted, with `ChatListLayout`.
///
/// JS sends the rows as `RowBatch` JSON in the `batch` prop. Each change of the rows or of the frame
/// goes through `change()`: the layout measures the rows in its pass, and the view sets the offset
/// that `PlaceRule` gives before the frame is drawn, so what the user reads does not move. The view
/// decides "at the bottom" from the offset at the change, and tells JS with `atBottom`. It sends the
/// scroll events for the Scroll log and the horizontal drags for the Pane Swipe (D5). The rows' texts
/// select in place (ADR 0052): a tap outside the selection clears it, and no Pane Swipe starts while it shows.
/// A tap anywhere on the view, the Bottom Slot too, puts the keyboard down when the finger lifts. A tap on a
/// link in a row puts it down when the link opens.
///
/// The view's React Native children are the Bottom Slot (D3): the list puts them in its content after
/// the last row, in `SlotHost`, and their height goes into the layout pass that places the rows.
/// Near the top it asks JS for the older page (`topReached`, rule 3).
///
/// The rows follow the phone's text size (`RowType`): when it changes, every row is measured again in the new
/// fonts, and the place rules hold what the user reads, as for any other change of heights.
final class ChatListView: ExpoView, UICollectionViewDataSource, UICollectionViewDelegate, UIGestureRecognizerDelegate {
  let onChatListEvent = EventDispatcher()

  /// The place to open at, before the first frame (rule 4). Read once, at the first change with rows.
  var initialPlace: SavedPlace?
  /// Whether a horizontal drag is the Pane Swipe's. False on a thread screen and while the view is hidden.
  var swipes = false {
    didSet { swipePan.isEnabled = swipes }
  }
  var palette = RowPalette() {
    didSet { if palette != oldValue { paletteChanged = true } }
  }
  /// The fonts of the text size that the rows were measured in.
  private var type = RowType(.unspecified)
  /// The newest `batch` prop, applied with the other props in `propsUpdated`.
  var batchJSON = ""
  /// The height of the glass bar over the view (ADR 0097): the rows scroll under it. A change moves the rows,
  /// and `propsUpdated` holds the place.
  var topInset: CGFloat {
    get { layout.topInset }
    set {
      layout.topInset = newValue
      claimBarEdge()
    }
  }
  /// False while the Terminal View shows: the list then gives the bar no scroll edge effect.
  var shown = false {
    didSet { if shown != oldValue { claimBarEdge() } }
  }

  private let layout = ChatListLayout()
  private lazy var list = ChatCollectionView(frame: .zero, collectionViewLayout: layout)
  private lazy var swipePan = UIPanGestureRecognizer(target: self, action: #selector(swiped))
  private lazy var clearTap = UITapGestureRecognizer(target: self, action: #selector(clearSelection))
  private lazy var keyboardTap = LiftTap(target: self, action: #selector(putKeyboardDown))
  private let slot = SlotHost()
  /// Publishes where the slot is drawn (`publishSlotOrigin`). Only its `tag` and content origin are used.
  private let slotOrigin = SwiftUIVirtualViewObjC()

  private var cache = RowCache()
  private var rows: [WireRow] = []
  private var appliedJSON = ""
  private var paletteChanged = false
  /// Each row's measure, for the width it was measured at, until its `rev` changes.
  private var measured: [String: Measured] = [:]
  private var newHeights: [(String, Double)] = []
  /// The width the visible cells drew their rows for.
  private var drawnWidth: CGFloat = 0

  /// The list as the last change left it: the "before" of the next change.
  private var shape = ListShape.empty
  private var placed = false
  private var atBottom = true
  /// True while `change()` sets the offset: the scroll it makes is not the user's.
  private var changing = false
  /// True while the animated scroll that JS asked for runs: a change then goes to the new bottom.
  private var goingToBottom = false
  private var forceScrollEvent = false
  private var lastScrollEventAt: CFTimeInterval = 0
  private var visibleKeys: [String] = []
  /// Whether the top of the view was near the top of the content at the last offset.
  private var nearTop = false
  /// The screen's controller while it names the list as its top scroll view.
  private weak var barController: UIViewController?

  private struct Measured {
    let rev: Int
    let width: CGFloat
    let drawing: RowDrawing
  }

  /// Scroll events at most this often while a finger or a fling moves the list, as `scrollEventThrottle` did.
  private static let scrollEventEvery: CFTimeInterval = 0.032
  /// The ratio of `src/lib/pan-axis.ts`: a drag is horizontal when it starts this many times further sideways.
  private static let horizontalPanRatio: CGFloat = 1.5

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    list.backgroundColor = .clear
    list.contentInsetAdjustmentBehavior = .never
    list.showsVerticalScrollIndicator = false
    list.alwaysBounceVertical = true
    // A status-bar tap would throw the reader's place away: near the top each older page loads, and the scroll
    // goes on through them to the first Entry. The way through the chat is the finger, and back is the ↓ button.
    list.scrollsToTop = false
    list.keyboardDismissMode = .none
    list.dataSource = self
    list.delegate = self
    list.register(ChatRowCell.self, forCellWithReuseIdentifier: ChatRowCell.reuse)
    list.accessibilityIdentifier = "chat-list-native"
    layout.measure = { [weak self] index, width in self?.height(at: index, width: width) ?? 0 }
    addSubview(list)
    list.addSubview(slot)
    slot.onHeight = { [weak self] height in self?.slotResized(height) }
    // A single-finger pan that UIKit starts after its own slop of about 10 points. The list's scroll
    // waits for it to fail, so a drag is the Pane Swipe's or the list's, never both.
    swipePan.maximumNumberOfTouches = 1
    // The stack makes a recognizer with this name wait for its edge pop, so a drag that UIKit takes at
    // the left edge is the Back Swipe (ADR 0102).
    swipePan.name = "muxify.waitsForEdgePop"
    swipePan.delegate = self
    swipePan.isEnabled = false
    addGestureRecognizer(swipePan)
    list.panGestureRecognizer.require(toFail: swipePan)
    // It takes no touch from the rows: it only sees where a tap ends.
    clearTap.cancelsTouchesInView = false
    clearTap.delaysTouchesEnded = false
    clearTap.delegate = self
    addGestureRecognizer(clearTap)
    keyboardTap.cancelsTouchesInView = false
    keyboardTap.delaysTouchesEnded = false
    keyboardTap.delegate = self
    addGestureRecognizer(keyboardTap)
    if #available(iOS 17.0, *) {
      registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (view: Self, _: UITraitCollection) in view.textSizeChanged() }
    }
  }

  override func traitCollectionDidChange(_ previous: UITraitCollection?) {
    super.traitCollectionDidChange(previous)
    if #unavailable(iOS 17.0), traitCollection.preferredContentSizeCategory != previous?.preferredContentSizeCategory { textSizeChanged() }
  }

  /// The view joins a window with the phone's text size, and the user can change it while the list shows.
  override func didMoveToWindow() {
    super.didMoveToWindow()
    textSizeChanged()
    claimBarEdge()
  }

  /// A drawing holds its fonts: the rows are measured and drawn again, and `change()` keeps the place for the new
  /// heights. No cell keeps a height or a drawing of the old size.
  private func textSizeChanged() {
    let next = RowType(traitCollection.preferredContentSizeCategory)
    guard next != type else { return }
    type = next
    let offset = Double(list.contentOffset.y)
    measured = [:]
    layout.rowsChanged(rows.map(\.key))
    list.reloadData()
    change(from: offset)
  }

  deinit {
    slotOrigin.clearContentOrigin()
  }

  /// The bar's scroll edge effect blurs the rows under it, so its title stays readable. UIKit gives the effect to
  /// the scroll view that the screen's controller names, and by itself finds only one on the first subview of
  /// each level, which this list is not.
  private func claimBarEdge() {
    if window != nil, shown, layout.topInset > 0, let controller = owningController {
      controller.setContentScrollView(list, for: .top)
      barController = controller
    } else if let controller = barController {
      if controller.contentScrollView(for: .top) === list { controller.setContentScrollView(nil, for: .top) }
      barController = nil
    }
  }

  private var owningController: UIViewController? {
    var responder = next
    while let current = responder {
      if let controller = current as? UIViewController { return controller }
      responder = current.next
    }
    return nil
  }

  // MARK: Bottom Slot

  override func mountChildComponentView(_ childComponentView: UIView, index: Int) {
    slot.insertSubview(childComponentView, at: index)
  }

  override func unmountChildComponentView(_ childComponentView: UIView, index: Int) {
    childComponentView.removeFromSuperview()
  }

  /// The slot's views got a new height from their React Native layout: the rows stay where rules 1 and 2 put them.
  /// A `change()` that runs lays the slot out first, and places the rows with the new height itself.
  private func slotResized(_ height: CGFloat) {
    let offset = Double(list.contentOffset.y)
    layout.slotHeight = height
    if !changing { change(from: offset) }
  }

  /// `measure` in JS reads the shadow tree, where the slot's views are at the top of this view. Pressability
  /// compares each move of a touch with that measure, so a button in the slot would lose its press. Expo's
  /// shadow node adds the content origin of this view's tag to its children, as RN's ScrollView adds its offset.
  private func publishSlotOrigin() {
    guard tag != 0 else { return }
    if slotOrigin.tag != tag { slotOrigin.clearContentOrigin() }
    slotOrigin.tag = tag
    let drawn = list.convert(slot.frame.origin, to: self)
    slotOrigin.setContentOrigin(CGPoint(x: frame.minX + drawn.x, y: frame.minY + drawn.y))
  }

  // MARK: Rows

  /// Applies the props that changed, once Expo has set all of them.
  func propsUpdated() {
    // The offset before the rows change: the updates of the list can move it before `change()` reads it.
    let offset = Double(list.contentOffset.y)
    if batchJSON != appliedJSON {
      appliedJSON = batchJSON
      apply(batchJSON)
    } else if paletteChanged {
      // A drawing holds its colours: the rows draw again, at the same heights.
      measured = [:]
      layout.rowsChanged(rows.map(\.key))
      list.reloadData()
    }
    paletteChanged = false
    change(from: offset)
  }

  private func apply(_ json: String) {
    guard !json.isEmpty else { return }
    let next: [WireRow]
    do {
      next = try cache.apply(try RowBatch.decode(Data(json.utf8)))
    } catch RowContractError.missing {
      emit(.resync)
      return
    } catch {
      // A batch of another version, or one that does not decode, is a bug of the build: JS and native ship together.
      emit(.refused(reason: String(describing: error)))
      return
    }
    let keys = next.map(\.key)
    let kept = Set(keys)
    measured = measured.filter { kept.contains($0.key) }
    let old = rows
    guard !old.isEmpty, list.numberOfItems(inSection: 0) == old.count else {
      rows = next
      layout.rowsChanged(keys)
      list.reloadData()
      return
    }
    // Only the rows that came, went or changed: a cell whose row did not change keeps its views, so a selection
    // in it holds while the Agent writes.
    let difference = keys.difference(from: old.map(\.key))
    let oldRevs = Dictionary(uniqueKeysWithValues: old.map { ($0.key, $0.rev) })
    let changed = next.indices.filter { i in oldRevs[next[i].key].map { $0 != next[i].rev } ?? false }
    UIView.performWithoutAnimation {
      list.performBatchUpdates {
        rows = next
        layout.rowsChanged(keys)
        list.deleteItems(at: difference.removals.map(Self.item))
        list.insertItems(at: difference.insertions.map(Self.item))
      }
      if !changed.isEmpty { list.reconfigureItems(at: changed.map { IndexPath(item: $0, section: 0) }) }
    }
  }

  private static func item(_ change: CollectionDifference<String>.Change) -> IndexPath {
    switch change {
    case .insert(let offset, _, _), .remove(let offset, _, _): return IndexPath(item: offset, section: 0)
    }
  }

  private func height(at index: Int, width: CGFloat) -> CGFloat {
    let row = rows[index]
    if let known = measured[row.key], known.rev == row.rev, known.width == width { return known.drawing.height }
    let drawing = RowLook.drawing(for: row.content, width: width, palette: palette, type: type)
    measured[row.key] = Measured(rev: row.rev, width: width, drawing: drawing)
    newHeights.append((row.key, Double(drawing.height)))
    return drawing.height
  }

  func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int { rows.count }

  func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
    let cell = collectionView.dequeueReusableCell(withReuseIdentifier: ChatRowCell.reuse, for: indexPath)
    let row = rows[indexPath.item]
    guard let cell = cell as? ChatRowCell else { return cell }
    if let known = measured[row.key] { cell.show(known.drawing) }
    let key = row.key
    cell.onAction = { [weak self] action in
      switch action {
      case .toggle: self?.emit(.toggle(key: key))
      case .openThread: self?.emit(.openThread(key: key))
      case .showAll(let entry): self?.emit(.showAll(entry: entry))
      }
    }
    cell.onLink = { [weak self] url in
      self?.emit(.link(url: url))
      self?.window?.endEditing(true)
    }
    cell.onLinkAction = { [weak self] url, action in self?.emit(.linkAction(url: url, action: action)) }
    cell.onEntryAction = row.content.isMessage ? { [weak self] action in self?.emit(.entryAction(key: key, action: action)) } : nil
    return cell
  }

  // MARK: Place

  override func layoutSubviews() {
    super.layoutSubviews()
    if list.frame != bounds { change(from: Double(list.contentOffset.y)) }
    publishSlotOrigin()
  }

  /// Lays the rows out for the new rows or frame, and sets the offset that keeps the place: rule 4 before
  /// the first frame, then rules 1 and 2. All of it runs before UIKit draws the frame.
  private func change(from offset: Double) {
    // Props can come before the first layout pass: the list takes this view's frame here, so the
    // first place is measured in the real viewport.
    if list.frame != bounds { list.frame = bounds }
    guard bounds.width > 0, bounds.height > 0, !rows.isEmpty || layout.slotHeight > 0 else { return }
    let before = shape
    changing = true
    slot.layoutIfNeeded()
    list.layoutIfNeeded()
    // The layout measured the rows for a new width: the cells on the screen draw them again.
    if bounds.width != drawnWidth {
      drawnWidth = bounds.width
      list.reconfigureItems(at: list.indexPathsForVisibleItems)
    }
    let after = layout.shape(viewport: list.bounds.height)
    let target: Double
    // The animated scroll to the old bottom ends here: the list goes to the new bottom at once.
    let endsAnimation = placed && goingToBottom
    // Rule 4 waits for the rows: a slot that shows before them, as "Loading", does not take the saved place.
    if !placed && !rows.isEmpty {
      placed = true
      target = PlaceRule.restore(initialPlace, in: after)
      // Rule 4 puts the saved Anchor Row back where the user left it: the Scroll log names it as the cause.
      if let place = initialPlace, after.rows.contains(where: { $0.key == place.anchor }), abs(target - offset) > 0.5 {
        emit(.anchorHeld(anchor: place.anchor, by: target - offset))
      }
    } else if goingToBottom {
      goingToBottom = false
      target = after.maxOffset
    } else {
      let move = PlaceRule.move(from: before, at: offset, to: after)
      target = move.offset
      if case .anchor(let key) = move.held, abs(target - offset) > 0.5 { emit(.anchorHeld(anchor: key, by: target - offset)) }
    }
    if after.content != before.content { emit(.content(height: after.content)) }
    if after.viewport != before.viewport { emit(.viewport(height: after.viewport)) }
    for (key, height) in newHeights { emit(.rowHeight(key: key, height: height)) }
    newHeights.removeAll()
    shape = after
    if abs(Double(list.contentOffset.y) - target) > 0.25 {
      forceScrollEvent = true
      // The property keeps a fling going from the new offset; `setContentOffset(_:animated:)` ends it.
      if endsAnimation { list.setContentOffset(CGPoint(x: 0, y: target), animated: false) } else { list.contentOffset.y = target }
    }
    slot.frame = layout.slotFrame
    changing = false
    publishSlotOrigin()
    sawOffset(contentChanged: after.content != before.content)
  }

  /// What an offset means for JS: whether the list is at the bottom, which rows are in view, and whether it wants
  /// the older page. It asks again when the content changes near the top, as after a page too short to leave it.
  private func sawOffset(contentChanged: Bool = false) {
    let offset = Double(list.contentOffset.y)
    let now = PlaceRule.isAtBottom(offset, in: shape)
    if now != atBottom {
      atBottom = now
      emit(.atBottom(now))
    }
    // A row that is all under the glass bar is not in view: the bar blurs it.
    let top = offset + Double(layout.topInset)
    let bottom = offset + shape.viewport
    let keys = shape.rows.filter { $0.bottom > top && $0.top < bottom && $0.key != ListShape.slotKey }.map(\.key)
    if keys != visibleKeys {
      visibleKeys = keys
      emit(.visible(keys: keys))
    }
    let near = !rows.isEmpty && PlaceRule.nearTop(offset, in: shape)
    if near && (!nearTop || contentChanged) { emit(.topReached) }
    nearTop = near
  }

  private func sendPlace() {
    guard !atBottom, let place = PlaceRule.anchor(at: Double(list.contentOffset.y), in: shape) else { return }
    emit(.place(place))
  }

  /// JS asks for the bottom: the "↓ N new" pill, or a message the user sent.
  func scrollToBottom(animated: Bool) {
    let target = CGPoint(x: 0, y: shape.maxOffset)
    goingToBottom = animated && abs(list.contentOffset.y - target.y) > 0.5
    list.scroll(to: target, animated: animated)
    if !animated { sawOffset() }
  }

  // MARK: Scroll events

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    let now = CACurrentMediaTime()
    if forceScrollEvent || now - lastScrollEventAt >= Self.scrollEventEvery {
      forceScrollEvent = false
      lastScrollEventAt = now
      emit(.scroll(offset: Double(scrollView.contentOffset.y), content: shape.content, viewport: shape.viewport))
    }
    publishSlotOrigin()
    if !changing { sawOffset() }
  }

  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
    goingToBottom = false
    emit(.dragBegin(offset: Double(scrollView.contentOffset.y)))
  }

  func scrollViewWillEndDragging(_ scrollView: UIScrollView, withVelocity velocity: CGPoint, targetContentOffset: UnsafeMutablePointer<CGPoint>) {
    emit(.dragEnd(offset: Double(scrollView.contentOffset.y), velocity: Double(velocity.y)))
  }

  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
    if !decelerate { sendPlace() }
  }

  func scrollViewWillBeginDecelerating(_ scrollView: UIScrollView) {
    emit(.momentumBegin(offset: Double(scrollView.contentOffset.y)))
  }

  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) {
    emit(.momentumEnd(offset: Double(scrollView.contentOffset.y)))
    sendPlace()
  }

  func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) {
    goingToBottom = false
    emit(.momentumEnd(offset: Double(scrollView.contentOffset.y)))
    sendPlace()
  }

  // MARK: Pane Swipe

  /// D5: native decides the axis. The pan starts only for a drag that goes sideways, and not while a text
  /// shows a selection: then a drag of its handles changes the range.
  /// UIKit asks it as the pan's delegate (the selector of `UIView`'s own method, which UIKit does not ask
  /// here): without the delegate, a vertical drag started the Pane Swipe and the list did not scroll.
  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard gestureRecognizer === swipePan else { return super.gestureRecognizerShouldBegin(gestureRecognizer) }
    guard swipes, selectedText == nil else { return false }
    let moved = swipePan.translation(in: self)
    return abs(moved.x) > abs(moved.y) * Self.horizontalPanRatio
  }

  // MARK: Selection

  /// The row text that shows a selection. UIKit keeps one at a time: the text that selects takes the first responder.
  private var selectedText: UITextView? {
    list.visibleCells.lazy.compactMap { ($0 as? ChatRowCell)?.selectedText }.first
  }

  /// The clear tap sees only a tap that ends outside the selected range, also in the same text (ADR 0052).
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard gestureRecognizer === clearTap else { return true }
    guard let text = selectedText, let range = text.selectedTextRange else { return false }
    let point = touch.location(in: text)
    return !text.selectionRects(for: range).contains { $0.rect.contains(point) }
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
    gestureRecognizer === clearTap || gestureRecognizer === keyboardTap
  }

  /// The tap of a row's text takes the keys only after UIKit's wait for a double tap, about 350 ms after the
  /// lift, and a tap between rows or on a button takes none. So the list ends the editing itself, at the lift.
  /// The Composer reports it as the user's move, and the Keyboard Intent follows. A tap in the selected range
  /// keeps the selection: the text that selects holds the keys, and no keyboard is up.
  /// A keyboard that goes down moves the last rows, and UIKit looks for a link where the finger was only after
  /// the same wait. So a tap on a link leaves the keyboard up at the lift, and `onLink` ends the editing.
  @objc private func putKeyboardDown() {
    guard selectedText == nil, !isOnLink(keyboardTap.location(in: self)) else { return }
    window?.endEditing(true)
  }

  /// Asks only the view that gets the touch: a button near a link is not the link.
  private func isOnLink(_ point: CGPoint) -> Bool {
    var view = hitTest(point, with: nil)
    while let current = view, !(current is RowText) { view = current.superview }
    guard let text = view as? RowText else { return false }
    return text.hasLink(near: convert(point, to: text))
  }

  @objc private func clearSelection() {
    guard let text = selectedText else { return }
    text.selectedRange = NSRange(location: text.selectedRange.location, length: 0)
  }

  @objc private func swiped() {
    let dx = Double(swipePan.translation(in: self).x)
    let velocity = Double(swipePan.velocity(in: self).x)
    switch swipePan.state {
    case .began: emit(.swipe(phase: .began, dx: dx, velocity: velocity))
    case .changed: emit(.swipe(phase: .moved, dx: dx, velocity: velocity))
    case .ended: emit(.swipe(phase: .ended, dx: dx, velocity: velocity))
    case .cancelled, .failed: emit(.swipe(phase: .cancelled, dx: dx, velocity: velocity))
    default: break
    }
  }

  private func emit(_ event: ChatListEvent) {
    guard let payload = try? event.payload() else { return }
    onChatListEvent(payload)
  }
}

/// The Bottom Slot in the list's content. Fabric lays out its React Native views; the slot is as high as they are,
/// and says when that changes. A subview that changes its size lays out its superview again, before the frame draws.
final class SlotHost: UIView {
  var onHeight: ((CGFloat) -> Void)?
  private var height: CGFloat = 0

  override func layoutSubviews() {
    super.layoutSubviews()
    let now = subviews.map(\.frame.maxY).max() ?? 0
    guard now != height else { return }
    height = now
    onHeight?(now)
  }

  override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    setNeedsLayout()
  }

  override func willRemoveSubview(_ subview: UIView) {
    super.willRemoveSubview(subview)
    setNeedsLayout()
  }
}

/// The list's scroll view. `ChatListView` sets its offset before each frame draws (`PlaceRule`), so UIKit must not
/// move it on its own: when the content gets shorter than the offset, as when the Bottom Slot shrinks, UIKit
/// animates the offset to the new end. An offset that `ChatListView` sets during that animation shifts it, and
/// the list ends one shrink above the bottom. Here every UIKit scroll is instant, and only `scroll(to:animated:)`
/// animates.
final class ChatCollectionView: UICollectionView {
  func scroll(to offset: CGPoint, animated: Bool) {
    super.setContentOffset(offset, animated: animated)
  }

  override func setContentOffset(_ contentOffset: CGPoint, animated: Bool) {
    super.setContentOffset(contentOffset, animated: false)
  }
}

/// A tap that ends at the lift of one finger that moved at most 10 points. It is not a `UITapGestureRecognizer`,
/// because a `UIControl` refuses a single tap of a view above it, and the tap must also see the rows' buttons.
/// It does not wait for a double tap, and it takes no touch from the views under it.
private final class LiftTap: UIGestureRecognizer {
  private static let slop: CGFloat = 10
  private var start: CGPoint = .zero

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    guard touches.count == 1, numberOfTouches <= 1, let touch = touches.first else {
      state = .failed
      return
    }
    start = touch.location(in: view)
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let touch = touches.first else { return }
    let point = touch.location(in: view)
    if hypot(point.x - start.x, point.y - start.y) > Self.slop { state = .failed }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    state = .recognized
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    state = .failed
  }
}
