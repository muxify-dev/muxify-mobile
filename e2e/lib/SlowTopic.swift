let slow = "This is taking longer than usual."
let down = "Dev Host does not answer. Trying again."
let needs = "Still no answer. Check that Dev Host is on and that this phone is online."

func edges(_ screen: Screen, _ id: String) -> [Int] {
    guard let width = screen.nodes.first?.rect?.width, width > 0 else { fail("missing app frame") }
    let scale = CGFloat(screen.width) / width
    // XCTest can give the enclosing screen the same label as the progress bar.
    guard let frame = screen.nodes.last(where: { $0.identifier == id || $0.label == id })?.rect?.bounds
    else { fail("missing frame for \(id)") }
    return [frame.minX, frame.minY, frame.maxX, frame.maxY].map { Int(($0 * scale).rounded()) }
}

func checkOpen(_ initial: String, _ stages: [(String, String)]) throws {
    let before = try Screen(initial)
    guard !before.nodes.contains(where: { $0.label == slow }) else { fail("early status on \(initial)") }
    for (name, words) in stages {
        let screen = try Screen(name)
        for id in ["BackButton", "topic-title", "Reading the Pane"] {
            guard edges(screen, id) == edges(before, id) else { fail("\(id) moved on \(name)") }
        }
        guard !screen.nodes.contains(where: { $0.identifier?.hasPrefix("notice-") == true }) else {
            fail("popup on \(name)")
        }
        let line = screen.frame(words)
        let ink = screen.matching(line) { r, g, b in
            r > 210 && b < 115 && (name == "needs" ? g < 110 : g > 115 && g < 195)
        }
        guard ink.count > 40 else { fail("wrong text colour on \(name)") }
        print("PASS \(name): \(words) with \(ink.count) matching pixels and fixed frames")
    }
}

try checkOpen("connecting", [("first", slow)])
try checkOpen("switching", [("longer", slow), ("down", down), ("needs", needs)])

func markColour(_ screen: Screen) -> [Int] {
    let area = screen.frame("Reading the Pane")
    let middle = CGRect(x: area.midX - 115, y: area.midY - 92, width: 230, height: 184)
    let ink = screen.matching(middle) { r, g, b in r < 50 && g > 65 && g < 170 && b > 210 }
    guard ink.count > 200 else { fail("missing blue M in \(screen.name): \(ink.count) pixels") }
    let solid = ink.min { (screen.pixels[$0], screen.pixels[$0 + 1], screen.pixels[$0 + 2]) <
                            (screen.pixels[$1], screen.pixels[$1 + 1], screen.pixels[$1 + 2]) }!
    return (0...2).map { Int(screen.pixels[solid + $0]) }
}

let firstInk = markColour(try Screen("first"))
for name in ["longer", "down", "needs"] {
    let ink = markColour(try Screen(name))
    guard ink == firstInk else { fail("M changed from \(firstInk) to \(ink) in \(name)") }
}
print("PASS: the same blue M on the first open and switch, RGB \(firstInk)")

let first = try Screen("first")
let needsHelp = try Screen("needs")
let retry = try Screen("retry")
for screen in [needsHelp, retry] {
    guard edges(screen, "Reading the Pane") == edges(first, "Reading the Pane") else {
        fail("the M moved on \(screen.name)")
    }
}
let action = "Trying now…"
guard edges(needsHelp, "Try now") == edges(retry, action),
      edges(needsHelp, needs) == edges(retry, needs),
      edges(needsHelp, "Go Home") == edges(retry, "Go Home") else { fail("retry moved the buttons or reason") }
let amber = retry.matching(retry.frame(action)) { r, g, b in r > 210 && g > 115 && g < 195 && b < 115 }
guard amber.count > 40 else { fail("retry did not turn amber") }
print("PASS: fixed M and buttons, \(amber.count) amber pixels in \(action)")

if URL(fileURLWithPath: CommandLine.arguments[1]).lastPathComponent == "6000" {
    let refused = try Screen("refused")
    let reason = refused.frame("Dev Host did not accept the sign-in.")
    let red = refused.matching(reason) { r, g, b in r > 210 && g < 110 && b < 115 }
    guard red.count > 40, edges(refused, "Reading the Pane") == edges(first, "Reading the Pane"),
          !refused.nodes.contains(where: { $0.label == "Try now" || $0.label == "Try again" }) else {
        fail("the refusal moved the M or offered a retry")
    }
    _ = refused.frame("Edit Host")
    print("PASS: refused sign-in in red with Edit Host and the same M frame")
}
