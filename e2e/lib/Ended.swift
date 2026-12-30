
let live = try Screen("live")
let ended = try Screen("ended")
let pane = live.frame("surface-area")
guard pane == ended.frame("surface-area") else { fail("the Surface moved") }
let cyan: (UInt8, UInt8, UInt8) -> Bool = { r, g, b in r < 80 && g > 185 && b > 185 }
let middle = pane.insetBy(dx: 0, dy: pane.height * 0.4)
let text = live.matching(middle, cyan)
guard text.count > 200 else { fail("no reference text in the live Session") }
let missing = text.subtracting(ended.matching(middle, cyan)).count
guard missing * 100 < text.count else { fail("the last text moved or disappeared") }
let action = ended.frame("choose-session")
guard action.minY >= pane.maxY - 1 else { fail("the action covers the Pane") }
let ink = ended.matching(action) { r, g, b in r < 75 && g > 90 && g < 185 && b > 200 }
guard ink.count > 100 else { fail("the action is not blue") }
print("PASS: ended Session kept \\(text.count - missing) text pixels and a blue action below the Pane")
