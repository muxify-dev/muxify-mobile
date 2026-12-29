let before = try Screen("before")
let offline = try Screen("offline")
let after = try Screen("after")
// Accessibility reports fractional points. Compare all four edges on the screenshot grid.
func edges(_ screen: Screen, _ id: String) -> [Int] {
    guard let width = screen.nodes.first?.rect?.width, width > 0 else { fail("missing app frame") }
    let scale = CGFloat(screen.width) / width
    let frame = screen.frame(id)
    return [frame.minX, frame.minY, frame.maxX, frame.maxY].map { Int(($0 * scale).rounded()) }
}

for name in ["composer-input", "chat-view", CommandLine.arguments[2]] {
    let frame = edges(before, name)
    for screen in [offline, after] {
        let next = edges(screen, name)
        guard next == frame else { fail("\(name) moved from \(frame) to \(next) on \(screen.name)") }
    }
}
let message = offline.frame("Needs the link")
let red = offline.matching(message) { r, g, b in r > 190 && g < 125 && b < 125 }
guard red.count > 25 else { fail("Needs the link is not red") }
print("PASS: Needs the link in red, with the chat and Composer in place.")
