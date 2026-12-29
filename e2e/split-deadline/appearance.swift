
let pane = try Screen("before").frame("surface-area")
let slot = try Screen("waiting").frame("placeholder-pane")
let sent = try Screen("sending").frame("placeholder-pane")
for (name, label, red) in [
    ("waiting", "New Pane waits", false),
    ("expired", "Not split: no link for 30 s", true),
    ("retry", "Waiting for link…", false),
    ("sending", "Splitting…", false),
    ("unknown", "Not known yet", false),
    ("refused", "No space for a new Pane", true)
] {
    let screen = try Screen(name)
    let frame = screen.frame("placeholder-pane")
    guard screen.frame("surface-area") == pane else { fail("the Surface moved in \(name)") }
    if ["waiting", "expired", "retry"].contains(name), frame != slot { fail("the retry moved in \(name)") }
    if name == "unknown", frame != sent { fail("the unanswered Split moved") }
    let text = screen.frame(label)
    guard frame.contains(text) else { fail("\(label) is outside the Placeholder") }
    let matches = screen.matching(text) { r, g, b in
        r >= 240 && (red ? abs(Int(g)-201) < 14 && abs(Int(b)-197) < 14
                         : abs(Int(g)-217) < 14 && abs(Int(b)-160) < 14)
    }
    guard matches.count > 80 else { fail("wrong colour for \(label)") }
    print("PASS: \(label), \(red ? "red" : "amber"), frame \(frame)")
}
