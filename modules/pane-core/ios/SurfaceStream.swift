import Foundation
import PaneCore
import TmuxPanes

final class SurfaceStream {
  final class Destination {
    let tag: Int
    let columns: Int
    let rows: Int

    init(tag: Int, columns: Int, rows: Int) {
      self.tag = tag
      self.columns = columns
      self.rows = rows
    }
  }

  private final class Binding {
    let destination: Destination
    var machine = TmuxPaneMachine()
    var cursor: Bool
    var painted = false
    var escape = [UInt8]()

    init(destination: Destination, cursor: Bool) {
      self.destination = destination
      self.cursor = cursor
    }
  }

  private final class Capture {
    let end: Data
    let read: ScreenRead
    weak var binding: Binding?
    var state: [Data]?
    var failed = false
    var replies: [ScreenRead.Reply] = []

    init(end: Data, read: ScreenRead, binding: Binding) {
      self.end = end
      self.read = read
      self.binding = binding
    }
  }

  private var parser = ControlModeParser()
  private var bindings: [PaneID: Binding] = [:]
  private var waiting: [Data: Capture] = [:]
  private var failures: [PaneID: Int] = [:]
  private var current: Capture?
  private let write: (Destination, Data, Bool) -> Void

  init(write: @escaping (Destination, Data, Bool) -> Void) {
    self.write = write
  }

  func surface(_ pane: String, tag: Int, live: Bool, cursor: Bool) {
    guard let id = PaneID(rawValue: pane) else { return }
    if tag == 0 {
      bindings[id] = nil
      failures[id] = nil
      return
    }
    guard let binding = bindings[id], binding.destination.tag == tag else { return }
    guard live else {
      bindings[id] = nil
      return
    }
    guard binding.cursor != cursor else { return }
    binding.cursor = cursor
    if binding.painted {
      write(binding.destination, Data((cursor ? "\u{1b}[?25h" : "\u{1b}[?25l").utf8), false)
    }
  }

  func capture(_ pane: String, tag: Int, columns: Int, rows: Int, cursor: Bool, stateCommand: String) throws -> String {
    guard let id = PaneID(rawValue: pane), tag > 0, columns > 0, rows > 0,
          !stateCommand.contains("\n"), !stateCommand.contains("\r") else { throw CaptureError.invalidRequest }
    let destination = Destination(tag: tag, columns: columns, rows: rows)
    let binding = Binding(destination: destination, cursor: cursor)
    let cells = CellRect(left: 0, top: 0, columns: columns, rows: rows)
    let layout = WindowLayout(columns: columns, rows: rows, panes: [PlacedPane(id: id, cells: cells)], borders: [])
    let actions = binding.machine.handle(.layout(layout, zoomed: false, active: id))
    guard let read = actions.compactMap({ action -> ScreenRead? in
      if case .capture(let read) = action { return read }
      return nil
    }).first else { throw CaptureError.invalidRequest }

    bindings[id] = binding
    let token = UUID().uuidString
    let begin = "muxify-start-\(token)"
    let end = "muxify-end-\(token)"
    waiting[Data(begin.utf8)] = Capture(end: Data(end.utf8), read: read, binding: binding)
    // An error stops the rest of a command line. The final marker must still answer the pending request.
    return ["display-message -p \(begin)", ([stateCommand] + read.commands).joined(separator: " ; "),
            "display-message -p \(end)"].joined(separator: "\n")
  }

  private enum CaptureError: Error { case invalidRequest }

  func push(_ bytes: Data) -> [[String: Any]] {
    parser.feedRecords(bytes).compactMap { record in
      switch record {
      case .output(let pane, let data):
        guard let binding = bindings[pane] else { return ["kind": "activity", "pane": pane.rawValue] }
        for action in binding.machine.handle(.output(pane, data)) {
          if case .output(_, let chunk) = action { deliver(chunk, to: binding, screen: false) }
        }
        return ["kind": "activity", "pane": pane.rawValue]
      case .paused(let pane):
        return ["kind": "paused", "pane": pane.rawValue]
      case .reply(let number, let ok, true, let lines):
        if let current { return consume(current, number: number, ok: ok, lines: lines) }
        if ok, lines.count == 1, let capture = waiting.removeValue(forKey: lines[0]) {
          current = capture
          return nil
        }
        return ControlStream.event(record)
      default:
        return ControlStream.event(record)
      }
    }
  }

  private func consume(_ capture: Capture, number: Int, ok: Bool, lines: [Data]) -> [String: Any]? {
    if ok, lines == [capture.end] {
      current = nil
      let pane = capture.read.pane
      guard capture.binding?.painted == true, let state = capture.state else {
        let delay = ScreenRead.pause(after: failures[pane, default: 0])
        if capture.binding != nil { failures[pane, default: 0] += 1 }
        return ["kind": "reply", "id": number, "ok": false, "mine": true,
                "lines": [Data("Cannot read the Pane".utf8)], "retryAfterMs": Int(delay * 1000)]
      }
      failures[pane] = nil
      return ControlStream.event(.reply(number: number, ok: true, mine: true, lines: state))
    }
    guard let binding = capture.binding, !capture.failed else { return nil }
    if capture.state == nil {
      if ok, lines.count == 1, lines[0].starts(with: "<pane-state>".utf8) { capture.state = lines }
      else { capture.failed = true }
      return nil
    }
    capture.replies.append((ok, lines))
    paintWhenCaptureComplete(capture, on: binding)
    return nil
  }

  private func paintWhenCaptureComplete(_ capture: Capture, on binding: Binding) {
    guard capture.replies.count == capture.read.commands.count else { return }
    for action in binding.machine.handle(.reply(capture.read, capture.replies)) {
      if case .screen(_, let bytes) = action {
        deliver(bytes, to: binding, screen: true)
        binding.painted = true
      }
    }
  }

  private func deliver(_ bytes: Data, to binding: Binding, screen: Bool) {
    let pin = "\u{1b}[=1;1u".utf8
    let hide = "\u{1b}[?25l".utf8
    if screen, let end = bytes.range(of: Data("\u{1b}[?2026l".utf8), options: .backwards) {
      // The captured tail may be part of a character or escape. Nothing can come between it and live output.
      var payload = Data(bytes[..<end.lowerBound])
      payload.append(contentsOf: pin)
      if !binding.cursor { payload.append(contentsOf: hide) }
      payload.append(bytes[end.lowerBound...])
      let pending = bytes[end.upperBound...]
      if let start = pending.lastIndex(of: 0x1b), pending.endIndex - start <= 16 {
        binding.escape = Array(pending[start...])
      }
      write(binding.destination, payload, true)
      return
    }

    guard !binding.escape.isEmpty || bytes.contains(0x1b) else {
      write(binding.destination, bytes, screen)
      return
    }
    var payload = Data()
    var start = bytes.startIndex
    for index in bytes.indices {
      let byte = bytes[index]
      if byte == 0x1b { binding.escape = [byte]; continue }
      guard !binding.escape.isEmpty else { continue }
      binding.escape.append(byte)
      if binding.escape.count == 2 && byte == 0x5b { continue }
      if binding.escape.count < 16 && (0x20...0x3f).contains(byte) { continue }
      let sequence = binding.escape
      binding.escape = []
      let reset = sequence.elementsEqual("\u{1b}c".utf8)
      let mode = sequence.dropFirst(2).dropLast()
      let alternate = (byte == 0x68 || byte == 0x6c) &&
        ["?1049", "?1047", "?47"].contains { mode.elementsEqual($0.utf8) }
      let keyboard = byte == 0x75 && mode.first.map { (0x3c...0x3e).contains($0) } == true
      let repin = reset || alternate || keyboard
      let suppress = !binding.cursor && (repin || (byte == 0x68 && mode.elementsEqual("?25".utf8)))
      guard repin || suppress else { continue }
      payload.append(bytes[start...index])
      if repin { payload.append(contentsOf: pin) }
      if suppress { payload.append(contentsOf: hide) }
      start = index + 1
    }
    if start == bytes.startIndex { write(binding.destination, bytes, screen); return }
    payload.append(bytes[start...])
    write(binding.destination, payload, screen)
  }
}
