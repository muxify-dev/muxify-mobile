let connected = try Screen("connected")
for name in ["reconnecting", "unanswered", "try"] {
    let current = try Screen(name)
    for id in ["surface-area", "tab", "Keyboard"] {
        guard current.frame(id) == connected.frame(id) else { fail("\(id) moved in \(name)") }
    }
    let area = current.frame("header-doing")
    let ink = current.matching(area) { r, g, b in
        if name == "try" { return r > 190 && g < 105 && b < 110 }
        return r > 190 && g > 110 && g < 215 && b < 95
    }
    guard ink.count > 10 else { fail("wrong status colour in " + name) }
}
print("PASS: three link stages kept the Surface fixed and showed amber, amber and red")
