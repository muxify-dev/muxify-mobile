// A Debug launch may spend several frames on Metro before the app draws.
func blueMark(_ url: URL) -> Bool {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
          let context = CGContext(data: nil, width: 240, height: 240, bitsPerComponent: 8,
              bytesPerRow: 960, space: CGColorSpace(name: CGColorSpace.sRGB)!,
              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
          let data = context.data else { return false }
    let pixels = data.assumingMemoryBound(to: UInt8.self)
    let height = CGFloat(image.height) * 240 / CGFloat(image.width)
    context.draw(image, in: CGRect(x: 0, y: (240 - height) / 2, width: 240, height: height))
    var left = 0, right = 0
    for y in 60..<180 {
        for x in 44..<196 {
            let at = (y * 240 + x) * 4
            if pixels[at] < 80 && pixels[at+1] > 65 && pixels[at+1] < 185 && pixels[at+2] > 205 {
                if x < 120 { left += 1 } else { right += 1 }
            }
        }
    }
    return min(left, right) > 160
}

let files = FileManager.default
let samples = try files.contentsOfDirectory(at: URL(fileURLWithPath: CommandLine.arguments[2]), includingPropertiesForKeys: nil)
guard let mark = samples.first(where: { $0.lastPathComponent.hasPrefix("mark-") && blueMark($0) }) else {
    fail("no blue M in the middle of the launch picture")
}
try files.copyItem(at: mark, to: URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent("launch.png"))
let opening = try Screen("opening")
let restored = try Screen("restored")
let row = "Session e2e-reconnect"
guard opening.frame(row) == restored.frame(row) else { fail("Session moved on recovery") }
let orange = { (screen: Screen) in screen.matching(screen.frame(row)) { r, g, b in
    r > 210 && g > 115 && g < 195 && b < 115
}.count }
guard orange(opening) > 40, orange(restored) == 0 else {
    fail("Opening… amber pixels before and after the answer: \(orange(opening)), \(orange(restored))")
}
print("PASS: blue M, Home, amber Opening… (\(orange(opening)) pixels), stable Session after the answer")
