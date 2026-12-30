let slow = "This is taking longer than usual."
let down = "Dev Host does not answer. Trying again."
let needs = "Still no answer. Check that Dev Host is on and that this phone is online."

func edges(_ screen: Screen, _ id: String) -> [Int] {
    guard let width = screen.nodes.first?.rect?.width, width > 0 else { fail("missing app frame") }
    let scale = CGFloat(screen.width) / width
    let frame = screen.frame(id)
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
