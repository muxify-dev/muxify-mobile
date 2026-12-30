let before = try Screen("before")
let failed = try Screen("failed")
let opening = try Screen("opening")
for screen in [failed, opening] {
    for name in ["Draft field", "typed: draft-a", "Reload"] {
        guard screen.frame(name).equalTo(before.frame(name)) else { fail("\(name) moved on \(screen.name)") }
    }
}
let retry = failed.frame("Not opened · Try again")
let busy = opening.frame("Opening /settings…")
guard retry.equalTo(busy) else { fail("Try again changed size or moved") }
let red = failed.matching(retry) { r, g, b in r > 190 && g < 125 && b < 125 }
let amber = opening.matching(busy) { r, g, b in r > 190 && g > 120 && g < 205 && b < 95 }
guard red.count > 25 && amber.count > 25 else { fail("expected red failure and amber retry") }
print("PASS: fixed form, Reload and title. Red Not opened · Try again, amber Opening /settings…")
let progress = opening.frame("page-progress")
let blue = opening.matching(progress) { r, g, b in r < 100 && g > 65 && b > 195 }
print("Progress frame",progress,"blue pixels",blue.count)
guard progress.height <= 3 && blue.count > 25 else { fail("missing blue progress line") }
print("PASS: the slow link showed a thin blue line over the same form")
