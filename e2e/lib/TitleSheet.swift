
extension Screen {
    func button(_ label: String) -> CGRect {
        guard let rect = nodes.first(where: { $0.type == "Button" && $0.label == label })?.rect else {
            fail("missing button " + label)
        }
        return rect.bounds
    }
}

let available = try Screen("available")
func contrast(_ screen: Screen, _ id: String) -> Int {
    let area = screen.button(id).insetBy(dx: 5, dy: 5)
    var low = 255, high = 0
    _ = screen.matching(area) { r, g, b in
        let value = (Int(r) + Int(g) + Int(b)) / 3
        low = min(value, low)
        high = max(value, high)
        return false
    }
    return high - low
}
for (name, label) in [("unavailable", "No answer · Try now"), ("trying", "Trying now…")] {
    let current = try Screen(name)
    for id in ["Close Choose", "web-dev", "logs"] {
        guard available.button(id) == current.button(id) else { fail(id + " moved in " + name) }
    }
    let normal = contrast(available, "logs")
    let dim = contrast(current, "logs")
    guard normal > 50, (0.2...0.8).contains(Double(dim) / Double(normal)) else {
        fail("logs did not dim in " + name)
    }
    let status = current.button(label)
    guard status.minX > current.button("logs").midX, status.maxY < current.button("web-dev").minY else {
        fail("expected " + label + " on the right of Choose")
    }
    let ink = current.matching(status) { r, g, b in
        name == "trying" ? r > 185 && g > 95 && g < 212 && b < 95 : r > 190 && g < 105 && b < 110
    }
    guard ink.count > 10 else { fail("wrong colour for " + label) }
    print("PASS: fixed dim Windows and " + label + " in the Title Sheet header")
}
