let connected = try Screen("connected")
let stages = CommandLine.arguments.count > 2 ? ["trying"] : ["reconnecting", "unanswered", "try"]
for name in stages {
    let current = try Screen(name)
    for id in ["surface-area", "tab", "Keyboard"] {
        guard current.frame(id) == connected.frame(id) else { fail("\(id) moved in \(name)") }
    }
    let area = current.frame("header-doing")
    let ink = current.matching(area) { r, g, b in
        if name == "try" { return r > 245 && (195...207).contains(g) && (191...203).contains(b) }
        return r > 245 && (211...223).contains(g) && (154...166).contains(b)
    }
    guard ink.count > 300 else { fail("wrong status colour in " + name) }
}
print("PASS: fixed Surface and correct title colours for " + stages.joined(separator: ", "))
