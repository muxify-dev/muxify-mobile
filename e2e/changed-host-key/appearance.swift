let earlier = try Screen("earlier")
let before = try Screen("before")
let changed = try Screen("changed")
let scrolled = try Screen("scrolled")
let accepted = try Screen("accepted")
let pane = before.frame("surface-area")
let middle = pane.insetBy(dx: 0, dy: pane.height * 0.4)
let cyan: (UInt8, UInt8, UInt8) -> Bool = { r, g, b in r < 80 && g > 185 && b > 185 }
let text = before.matching(middle, cyan)
guard text.count > 200 else { fail("no cyan text in the middle of the Pane") }
for screen in [changed, accepted] {
    for id in ["surface-area", "tab", "Keyboard"] {
        let old = before.frame(id), new = screen.frame(id)
        guard old.equalTo(new) else { fail("\(screen.name): \(id) moved from \(old) to \(new)") }
    }
    let missing = text.subtracting(screen.matching(middle, cyan)).count
    guard missing * 100 < text.count else { fail("\(screen.name): \(missing) of \(text.count) text pixels moved or dimmed") }
}
guard scrolled.matching(middle, cyan) != text else { fail("the scroll indicator appeared but the text did not move") }
let saved = earlier.matching(middle, cyan)
guard saved.count > 200, saved.symmetricDifference(scrolled.matching(middle, cyan)).count * 100 < saved.count else {
    fail("the oldest saved rows changed colour or moved while offline")
}
let question = "Dev Host presented a different host key"
for screen in [changed, scrolled] {
    guard screen.nodes.contains(where: { $0.label?.hasPrefix(question) == true }) else {
        fail("\(screen.name): the question did not stay visible")
    }
    let warning = screen.frame("notice-blocker")
    let red = screen.matching(warning) { r, g, b in r > 190 && g < 125 && b < 125 }
    guard red.count > 30 else { fail("\(screen.name): the warning was not red") }
}
print("PASS: red warning. Pane \(pane) and Key Row stayed in place. \(text.count) cyan pixels checked before and after acceptance.")
