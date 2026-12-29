let before = try Screen("before-close")
let closed = try Screen("closed")
let opening = try Screen("opening")
let reopened = try Screen("reopened")
let field = before.frame("Draft field")
for screen in [closed, opening, reopened] {
    guard screen.frame("Draft field").equalTo(field) else { fail("Draft field moved on \(screen.name)") }
}
let blue = closed.matching(closed.frame("Closed · Open again")) { r, g, b in r < 100 && g > 65 && b > 195 }
guard blue.count > 25 else { fail("Closed · Open again was not blue") }
let amber = opening.matching(opening.frame("Opening…")) { r, g, b in r > 190 && g > 90 && g < 205 && b < 90 }
guard amber.count > 25 else { fail("Opening… was not amber") }
print("PASS: Open again stayed in the title. The form stayed at \(field).")
