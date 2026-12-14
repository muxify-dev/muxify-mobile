import Foundation

// Tests for ChatListPlace.swift: the place rules of ADR 0072, on row frames.

/// Rows of these heights, stacked from the top of the content, keyed "r0", "r1", ...
func stack(_ heights: [Double], keys: [String]? = nil, viewport: Double) -> ListShape {
  var top = 0.0
  var rows: [RowSpan] = []
  for (i, height) in heights.enumerated() {
    rows.append(RowSpan(key: keys?[i] ?? "r\(i)", top: top, height: height))
    top += height
  }
  return ListShape(rows: rows, content: top, viewport: viewport)
}

func placeTests() {
  let tens = Array(repeating: 100.0, count: 10)
  let before = stack(tens, viewport: 300)

  check("the Anchor Row is the first row whose bottom is below the top of the view",
        PlaceRule.anchor(at: 250, in: before) == SavedPlace(anchor: "r2", points: 50))
  check("a row whose bottom is the top of the view is not the Anchor Row",
        PlaceRule.anchor(at: 200, in: before) == SavedPlace(anchor: "r2", points: 0))

  // Rule 1.
  var grown = before.rows.map(\.height)
  grown.append(80)
  check("at the bottom, a new row keeps the newest row at the bottom",
        PlaceRule.move(from: before, at: 700, to: stack(grown, viewport: 300)) == PlaceMove(offset: 780, held: .bottom))
  check("near the bottom counts as at the bottom",
        PlaceRule.move(from: before, at: 660, to: stack(grown, viewport: 300)) == PlaceMove(offset: 780, held: .bottom))
  check("at the bottom, a frame made shorter for the keyboard keeps the newest row at the bottom",
        PlaceRule.move(from: before, at: 700, to: stack(tens, viewport: 0)) == PlaceMove(offset: 1000, held: .bottom))

  // Rule 2.
  var above = tens
  above[1] = 160
  check("scrolled up, a row above the Anchor Row that grows moves the offset by the same height",
        PlaceRule.move(from: before, at: 250, to: stack(above, viewport: 300)) == PlaceMove(offset: 310, held: .anchor("r2")))
  above[1] = 40
  check("scrolled up, a row above the Anchor Row that shrinks moves the offset by the same height",
        PlaceRule.move(from: before, at: 250, to: stack(above, viewport: 300)) == PlaceMove(offset: 190, held: .anchor("r2")))
  check("scrolled up, a row that comes above the Anchor Row moves the offset by its height",
        PlaceRule.move(from: before, at: 250, to: stack([30] + tens, keys: ["new"] + (0..<10).map { "r\($0)" }, viewport: 300))
          == PlaceMove(offset: 280, held: .anchor("r2")))
  var below = tens
  below[5] = 400
  below.append(100)
  check("scrolled up, a row below the Anchor Row that grows, and a new row, move nothing",
        PlaceRule.move(from: before, at: 250, to: stack(below, viewport: 300)) == PlaceMove(offset: 250, held: .anchor("r2")))
  var anchorGrows = tens
  anchorGrows[2] = 300
  check("scrolled up, the Anchor Row that grows keeps its top",
        PlaceRule.move(from: before, at: 250, to: stack(anchorGrows, viewport: 300)) == PlaceMove(offset: 250, held: .anchor("r2")))
  check("scrolled up, a frame made shorter for the keyboard keeps the Anchor Row",
        PlaceRule.move(from: before, at: 250, to: stack(tens, viewport: 0)) == PlaceMove(offset: 250, held: .anchor("r2")))
  let gone = stack(Array(repeating: 100.0, count: 9), keys: ["r0", "r1", "r3", "r4", "r5", "r6", "r7", "r8", "r9"], viewport: 300)
  check("when the Anchor Row goes, the next row after it holds the place",
        PlaceRule.move(from: before, at: 250, to: gone) == PlaceMove(offset: 150, held: .anchor("r3")))

  // Rule 2, for a tap that opens or folds a row above the Anchor Row: a tool row grows and shrinks, and a Tool group
  // shows its tool rows after it and takes them away again.
  var toolOpen = tens
  toolOpen[1] = 800
  let opened = stack(toolOpen, viewport: 300)
  check("scrolled up, a tool row above the Anchor Row that opens moves the offset by its growth",
        PlaceRule.move(from: before, at: 250, to: opened) == PlaceMove(offset: 950, held: .anchor("r2")))
  check("scrolled up, a tool row above the Anchor Row that folds moves the offset back",
        PlaceRule.move(from: opened, at: 950, to: before) == PlaceMove(offset: 250, held: .anchor("r2")))
  let groupKeys = ["r0", "r1", "m1", "m2", "m3"] + (2..<10).map { "r\($0)" }
  let groupOpen = stack([100, 100, 60, 60, 60] + Array(repeating: 100.0, count: 8), keys: groupKeys, viewport: 300)
  check("scrolled up, a Tool group above the Anchor Row that opens moves the offset by its tool rows",
        PlaceRule.move(from: before, at: 250, to: groupOpen) == PlaceMove(offset: 430, held: .anchor("r2")))
  check("scrolled up, a Tool group above the Anchor Row that folds moves the offset back",
        PlaceRule.move(from: groupOpen, at: 430, to: before) == PlaceMove(offset: 250, held: .anchor("r2")))

  // Rule 4.
  check("a saved place opens at its row and points",
        PlaceRule.restore(SavedPlace(anchor: "r4", points: 12.5), in: before) == 412.5)
  check("a saved place whose row is gone opens at the bottom",
        PlaceRule.restore(SavedPlace(anchor: "gone", points: 10), in: before) == 700)
  check("no saved place opens at the bottom", PlaceRule.restore(nil, in: before) == 700)
  check("rows that do not fill the view open at the top", PlaceRule.restore(nil, in: stack([50, 50], viewport: 300)) == 0)
}
