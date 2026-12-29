
let before = try Screen("before")
let logs = try Screen("logs")
let newest = try Screen("newest")
let opened = try Screen("opened")
let closed = try Screen("closed")

for screen in [logs, newest, opened, closed] {
    for id in ["surface-area", "tab", "Keyboard"] {
        let old = before.frame(id), new = screen.frame(id)
        guard old.equalTo(new) else { fail("\(screen.name): \(id) moved from \(old) to \(new)") }
    }
}

let cyan: (UInt8, UInt8, UInt8) -> Bool = { r, g, b in r < 80 && g > 185 && b > 185 }
let pane = before.frame("surface-area")
let middle = pane.insetBy(dx: 0, dy: pane.height * 0.4)
for (base, screen) in [(before, logs), (before, newest), (opened, closed)] {
    let text = base.matching(middle, cyan)
    guard text.count > 200 else { fail("\(base.name): no reference text in the Pane") }
    let missing = text.subtracting(screen.matching(middle, cyan)).count
    guard missing * 100 < text.count else { fail("\(screen.name): \(missing) of \(text.count) text pixels moved") }
}

for (screen, words, green, blue) in [(logs, "logs waits · Cancel", 217, 160),
                                     (newest, "web-dev waits · Cancel", 217, 160),
                                     (closed, "logs is closed", 201, 197)] {
    let line = screen.frame(words)
    guard line.maxY <= pane.minY + 1 else { fail("\(screen.name): the line covered the Pane") }
    let colour = screen.matching(line) { r, g, b in
        r >= 244 && abs(Int(g) - green) < 10 && abs(Int(b) - blue) < 10
    }
    guard colour.count > 100 else { fail("\(screen.name): wrong title colour") }
    print("PASS: \(words), \(colour.count) matching pixels, Pane at \(pane)")
}
