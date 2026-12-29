let before = try Screen("before")
let offline = try Screen("offline")
let after = try Screen("after")
for name in ["composer-input", "chat-view", CommandLine.arguments[2]] {
    let frame = before.frame(name)
    for screen in [offline, after] {
        guard screen.frame(name).equalTo(frame) else { fail("\(name) moved on \(screen.name)") }
    }
}
let message = offline.frame("Needs the link")
let red = offline.matching(message) { r, g, b in r > 190 && g < 125 && b < 125 }
guard red.count > 25 else { fail("Needs the link is not red") }
print("PASS: Needs the link in red, with the chat and Composer in place.")
