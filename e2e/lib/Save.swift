
let before = try Screen("before")
let area = before.frame("Save")
let blue: (UInt8, UInt8, UInt8) -> Bool = { r, g, b in b > 170 && g > 65 && r < 100 }
let amber: (UInt8, UInt8, UInt8) -> Bool = { r, g, b in r > 190 && g > 100 && g < 210 && b < 90 }
let red: (UInt8, UInt8, UInt8) -> Bool = { r, g, b in r > 180 && g < 110 && b < 110 }
for (name, words, colour) in [
    ("before", "Save", blue), ("saving", "Saving…", amber), ("edited", "Save", blue),
    ("refused", "Try again", red), ("retry", "Saving…", amber),
    ("unsure", "Check", red), ("checking", "Checking…", amber)
] {
    let screen = try Screen(name)
    guard screen.frame(words) == area else { fail("\(name): Save changed size or position") }
    for field in ["Topic title", "Topic Note", "Cancel"] {
        guard screen.frame(field) == before.frame(field) else { fail("\(name): \(field) moved") }
    }
    guard screen.matching(area, colour).count > 20 else { fail("\(name): wrong colour for \(words)") }
    print("Mockup 10 PASS \(name): \(words), colour, position and size")
}
