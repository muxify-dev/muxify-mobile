let before = try Screen("before")
let row = before.frame("Topic One")
let names = CommandLine.arguments[2] == "1" ? ["reading", "after"] : ["reading", "slow", "failed", "retry", "after"]
for name in names {
    let screen = try Screen(name)
    guard row == screen.frame("Topic One") else { fail("Topic One moved during " + name) }
    if name == "after" { continue }
    let failure = name == "failed"
    let words = screen.frame(failure ? "Not updated · Try again" : name == "slow" ? "Still searching…" : "Searching…")
    guard words.maxY <= row.minY + 1, words.minX >= screen.frame("Go to on Dev Host").maxX else {
        fail("the status overlaps the Host name or the first row in " + name)
    }
    let ink = screen.matching(words) { r, g, b in
        if failure { return r > 190 && g < 105 && b < 110 }
        return r > 185 && g > 80 && g < 210 && b < 90
    }
    guard ink.count > 10 else { fail("wrong status colour in " + name) }
    print("PASS: fixed Topic One row and correct header colour during " + name)
}
