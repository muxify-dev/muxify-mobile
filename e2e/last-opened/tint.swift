// The card of the Last Opened has the tint and the one beside it has none, in the light and in the dark picture.
func surface(_ screen: Screen, _ label: String) -> (r: Int, g: Int, b: Int) {
    // Left of the card's Button is only the row's own surface.
    let card = screen.frame(label)
    let scale = CGFloat(screen.width) / screen.nodes[0].rect!.width
    let at = (Int(card.midY * scale) * screen.width + Int((card.minX - 6) * scale)) * 4
    return (Int(screen.pixels[at]), Int(screen.pixels[at + 1]), Int(screen.pixels[at + 2]))
}
for (name, marked, plain) in [("light", "Topic Ship, Last opened", "Topic Dock"), ("dark", "Topic Ship, Last opened", "Topic Dock")] {
    let screen = try Screen(name)
    let (tinted, bare) = (surface(screen, marked), surface(screen, plain))
    // A grouped surface is a grey: its blue is at most a little above its red.
    guard bare.b - bare.r < 8 else { fail("\(name): the card that is not the last opened has a colour: \(bare)") }
    guard tinted.b - tinted.r > 20 else { fail("\(name): the last opened card has no tint: \(tinted), beside \(bare)") }
    guard (bare.r > 127) == (name == "light") else { fail("\(name): the card's surface is \(bare)") }
    print("PASS: \(name): the last opened card is \(tinted), the one beside it \(bare)")
}
