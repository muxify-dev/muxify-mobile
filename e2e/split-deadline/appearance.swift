
let first = try Screen("before")
let afterRetry = try Screen("afterRetry")
let beforeRefusal = try Screen("beforeRefusal")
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
    let reference = name == "refused" ? beforeRefusal : ["sending", "unknown"].contains(name) ? afterRetry : first
    let pane = reference.frame("surface-area")
    guard pane.contains(frame) else { fail("the Placeholder is outside the visible Pane in \(name)") }
    guard screen.frame("surface-area") == pane else { fail("the Surface moved in \(name)") }
    if ["waiting", "expired", "retry"].contains(name), frame != slot { fail("the retry moved in \(name)") }
    if name == "unknown", frame != sent { fail("the unanswered Split moved") }
    if name != "expired", name != "refused" {
        // The loading animation of a Session switch, in the accent blue.
        let picture = screen.matching(frame) { r, g, b in b > 170 && r < 110 && g > 70 && g < 200 }
        guard picture.count > 400 else { fail("no loading animation in \(name): \(picture.count) blue pixels") }
    }
    if name == "sending" {
        print("PASS: Splitting…, the animation and no words, frame \(frame)")
        continue
    }
    let text = screen.frame(label)
    guard frame.contains(text) else { fail("\(label) is outside the Placeholder") }
    let matches = screen.matching(text) { r, g, b in
        r >= 240 && (red ? abs(Int(g)-201) < 14 && abs(Int(b)-197) < 14
                         : abs(Int(g)-217) < 14 && abs(Int(b)-160) < 14)
    }
    guard matches.count > 80 else { fail("wrong colour for \(label)") }
    print("PASS: \(label), \(red ? "red" : "amber"), frame \(frame)")
}
