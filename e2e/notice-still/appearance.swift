import CoreGraphics
import Foundation
import ImageIO

func fail(_ reason: String) -> Never {
    print("FAIL: \(reason)")
    exit(1)
}

struct Snapshot: Decodable {
    let data: Tree
    struct Tree: Decodable { let nodes: [Node] }
    struct Node: Decodable {
        let label, identifier, type: String?
        let rect: Frame?
    }
    struct Frame: Decodable {
        let x, y, width, height: Double
        var bounds: CGRect { CGRect(x: x, y: y, width: width, height: height) }
    }
}

struct Screen {
    let name: String
    let nodes: [Snapshot.Node]
    let pixels: [UInt8]
    let width: Int
    let height: Int
    let scale: CGFloat

    init(_ name: String) throws {
        self.name = name
        let base = URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent(name)
        let data = try Data(contentsOf: base.appendingPathExtension("json"))
        let tree = try JSONDecoder().decode(Snapshot.self, from: data).data.nodes
        nodes = tree
        guard let source = CGImageSourceCreateWithURL(base.appendingPathExtension("png") as CFURL, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
              let points = tree.first?.rect?.width, points > 0 else { fail("missing screenshot or root for \(name)") }
        width = image.width
        height = image.height
        scale = CGFloat(image.width) / points
        guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                      bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
              let buffer = context.data else { fail("cannot read screenshot for \(name)") }
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        pixels = Array(UnsafeBufferPointer(start: buffer.assumingMemoryBound(to: UInt8.self), count: width * height * 4))
    }

    func frame(_ id: String) -> CGRect {
        // XCTest also gives the parent scroll view the label of the Home picker.
        guard let rect = nodes.first(where: {
            if id == "Home view" { return $0.type == "SegmentedControl" && $0.label == id }
            return $0.identifier == id || $0.label == id
        })?.rect else {
            fail("\(name): no frame for \(id)")
        }
        return rect.bounds
    }

    func sample(_ area: CGRect, _ inspect: (Int, Int, Int) -> Void) {
        let region = area.applying(CGAffineTransform(scaleX: scale, y: scale))
            .intersection(CGRect(x: 0, y: 0, width: width, height: height)).integral
        guard !region.isEmpty else { fail("\(name): no pixels in \(area)") }
        for y in Int(region.minY)..<Int(region.maxY) {
            for x in Int(region.minX)..<Int(region.maxX) {
                let at = (y * width + x) * 4
                inspect(Int(pixels[at]), Int(pixels[at + 1]), Int(pixels[at + 2]))
            }
        }
    }

    // The title of the Topic follows its icon. Compare contrast within the card
    // so the same test works with dark text and with light text.
    func contrast(_ id: String) -> Int {
        let row = frame(id)
        var low = 255, high = 0
        sample(CGRect(x: row.minX + 37, y: row.midY - 12, width: 65, height: 24)) { r, g, b in
            let value = (r + g + b) / 3
            low = min(value, low)
            high = max(value, high)
        }
        return high - low
    }

    func checkTitle(_ words: String, _ colour: String) {
        guard nodes.contains(where: { $0.identifier == "hosts-title" && $0.label == words }) else {
            fail("\(name): expected \(words) below Hosts")
        }
        guard !nodes.contains(where: { $0.label == "Host status" || $0.identifier?.hasPrefix("notice-") == true }) else {
            fail("\(name): Home has a status menu or a popup")
        }
        var amber = 0, red = 0
        sample(frame("hosts-title")) { r, g, b in
            if r > 245 && abs(g - 217) < 7 && abs(b - 160) < 7 { amber += 1 }
            if r > 245 && abs(g - 201) < 7 && abs(b - 197) < 7 { red += 1 }
        }
        switch colour {
        case "amber": guard amber > 300 && red < 20 else { fail("\(name): expected amber") }
        case "red": guard red > 300 && amber < 20 else { fail("\(name): expected red") }
        default: guard amber + red < 20 else { fail("\(name): status colour left after recovery") }
        }
        if colour != "none" {
            let frame = frame("hosts-title")
            let middle = frame.midY + 10.5
            let rows = (-8...8).filter { offset in
                var letters = 0
                sample(CGRect(x: frame.minX, y: middle + CGFloat(offset), width: frame.width, height: 1)) { r, g, b in
                    if r < 170 && g < 95 && b < 60 { letters += 1 }
                }
                return letters > 2
            }
            guard let first = rows.first, let last = rows.last, last - first >= 8, abs(first + last) <= 5 else {
                fail("\(name): expected full-size centred status text, found ink on rows \(rows)")
            }
        }
        print("PASS \(name): \(words), \(amber) amber and \(red) red pixels")
    }
}

let before = try Screen("before")
before.checkTitle("Hosts", "none")
let cards = ["One", "Two"].flatMap { ["Topic \($0), on Dev Host", "Topic \($0), on Mac mini"] }
for (name, words, colour) in [
    ("quiet", "Hosts", "none"),
    ("slow", "Dev Host is slow", "amber"),
    ("down", "Dev Host not answering", "amber"),
    ("needs", "No answer · Try now", "red"),
    ("trying", "Trying now…", "amber"),
    ("recovered", "Hosts", "none"),
    ("both", "No answer · Try now", "red"),
    ("restored", "Hosts", "none")
] {
    if CommandLine.arguments.last == "open" && !["slow", "recovered"].contains(name) { continue }
    let screen = try Screen(name)
    screen.checkTitle(words, colour)
    for id in ["hosts-title", "Home view"] + cards {
        let old = before.frame(id), new = screen.frame(id)
        guard old.equalTo(new) else { fail("\(name): \(id) moved from \(old) to \(new)") }
    }
    for card in cards {
        let normal = before.contrast(card), current = screen.contrast(card)
        guard normal > 80 else { fail("no text in \(card)") }
        let dimmed = name == "both" || (colour != "none" && card.hasSuffix("Dev Host"))
        let ratio = Double(current) / Double(normal)
        guard (dimmed ? 0.2...0.8 : 0.9...1.1).contains(ratio) else {
            fail("\(name): \(card) had contrast \(current) instead of \(normal), dimmed=\(dimmed)")
        }
    }
}
print("PASS: fixed title, view control and four cards. Only the cards of unavailable Hosts became dim.")
