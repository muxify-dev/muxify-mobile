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
