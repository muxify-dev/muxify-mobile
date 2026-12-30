import Foundation
import CoreGraphics
import ImageIO

func fail(_ message: String) -> Never {
    print("FAIL: \(message)")
    exit(1)
}

struct Tree: Decodable {
    let data: Snapshot
    struct Snapshot: Decodable { let nodes: [Node] }
    struct Node: Decodable {
        let type: String?
        let identifier: String?
        let label: String?
        let rect: Frame?
    }
    struct Frame: Decodable {
        let x, y, width, height: Double
        var bounds: CGRect { CGRect(x: x, y: y, width: width, height: height) }
    }
}

struct Screen {
    let name: String
    let nodes: [Tree.Node]
    let width: Int
    let height: Int
    let pixels: [UInt8]

    init(_ name: String) throws {
        self.name = name
        let base = URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent(name)
        let tree = try Data(contentsOf: base.appendingPathExtension("json"))
        nodes = try JSONDecoder().decode(Tree.self, from: tree).data.nodes
        guard let source = CGImageSourceCreateWithURL(base.appendingPathExtension("png") as CFURL, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { fail("missing screenshot for \(name)") }
        width = image.width
        height = image.height
        guard let context = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
                                      bytesPerRow: image.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
              let data = context.data else { fail("cannot read screenshot for \(name)") }
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        pixels = Array(UnsafeBufferPointer(start: data.assumingMemoryBound(to: UInt8.self), count: image.width * image.height * 4))
    }

    func frame(_ id: String) -> CGRect {
        guard let rect = nodes.first(where: { $0.identifier == id || $0.label == id })?.rect else {
            fail("\(name): no frame for \(id)")
        }
        return rect.bounds
    }

    // The Surface uses Metal. Its accessibility tree gives the frame, but only the picture shows the text.
    func matching(_ area: CGRect, _ matches: (UInt8, UInt8, UInt8) -> Bool) -> Set<Int> {
        guard let points = nodes.first?.rect?.width, points > 0 else { fail("missing application frame") }
        let scale = CGFloat(width) / points
        let region = area.applying(CGAffineTransform(scaleX: scale, y: scale))
            .intersection(CGRect(x: 0, y: 0, width: width, height: height)).integral
        guard !region.isEmpty else { fail("\(name): empty sample") }
        var result = Set<Int>()
        for y in Int(region.minY)..<Int(region.maxY) {
            for x in Int(region.minX)..<Int(region.maxX) {
                let at = (y * width + x) * 4
                if matches(pixels[at], pixels[at + 1], pixels[at + 2]) { result.insert(at) }
            }
        }
        return result
    }
}
