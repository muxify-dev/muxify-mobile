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
guard scrolled.frame("Jump to latest").minY > scrolled.frame("host-key-question").maxY else {
    fail("the question covers Jump to latest")
}
let question = "The host key of Dev Host changed"
for screen in [changed, scrolled] {
    guard screen.nodes.contains(where: { $0.label?.hasPrefix(question) == true }) else {
        fail("\(screen.name): the question did not stay visible")
    }
    let status = screen.frame("Read only")
    guard abs(status.midY - before.frame("pane-command").midY) <= 2 else { fail("Read only is outside the title line") }
    let red = screen.matching(status) { r, g, b in r > 100 && Int(r) - Int(g) > 30 && Int(r) - Int(b) > 30 }
    guard red.count > 30 else { fail("\(screen.name): Read only was not red") }
    for action in ["Review", "Go Home"] {
        let button = screen.frame(action)
        guard button.midY > pane.midY && button.maxY <= pane.maxY else { fail("\(action) was outside the bottom of the Pane") }
    }
}
guard !accepted.nodes.contains(where: { $0.label == "Read only" || $0.label == "Review" }) else {
    fail("acceptance left the warning on screen")
}
print("PASS: red warning. Pane \(pane) and Key Row stayed in place. \(text.count) cyan pixels checked before and after acceptance.")
