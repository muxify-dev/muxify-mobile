import Foundation

@main
struct SurfaceStreamTests {
  static func main() throws {
    var writes = [(Int, Data, Bool)]()
    let stream = SurfaceStream { writes.append(($0.tag, $1, $2)) }
    func capture(_ tag: Int) throws -> [String] {
      let request = try stream.capture("%4", tag: tag, columns: 60, rows: 14, cursor: true,
                                       stateCommand: "display-message -p '<pane-state>0'")
      let commands = request.components(separatedBy: "\n")
      precondition(commands.count == 3 && commands[1].contains("capture-pane"))
      return [commands[0], commands[2]].map { String($0.split(separator: " ").last!) }
    }
    var n = 0
    func reply(_ line: String? = nil, mine: Bool = true, ok: Bool = true) -> String {
      n += 1
      let edge = "1 \(n) \(mine ? 1 : 0)"
      return "%begin \(edge)\n" + (line.map { $0 + "\n" } ?? "") + (ok ? "%end " : "%error ") + edge + "\n"
    }
    func success(_ markers: [String]) -> String {
      reply(markers[0]) + reply("<pane-state>0") + reply() + reply("history_size=0 cursor_flag=1") +
      reply() + reply("screen-marker") + reply() + reply() + "%output %4 next\n" + reply(markers[1])
    }
    let first = try capture(11)
    let wire = reply("before") + "%output %4 old\n" + success(first) + reply("after")
    var replies = [[String: Any]]()
    for byte in wire.utf8 { replies.append(contentsOf: stream.push(Data([byte]))) }
    let answers = replies.compactMap { ($0["lines"] as? [Data])?.first }
    precondition(answers == ["before", "<pane-state>0", "after"].map { Data($0.utf8) })
    precondition(replies.allSatisfy { $0["bytes"] == nil })
    precondition(writes.count == 2 && writes[0].2 && writes[0].1.range(of: Data("screen-marker".utf8)) != nil)
    precondition(writes[1].1 == Data("next".utf8))
    stream.surface("%4", tag: 11, live: false, cursor: true)
    let hidden = stream.push(Data("%output %4 invisible\n".utf8))
    precondition(hidden.first?["kind"] as? String == "activity" && hidden.first?["bytes"] == nil)
    precondition(writes.count == 2)
    let superseded = try capture(12)
    let latest = try capture(13)
    _ = stream.push(Data((success(superseded) + success(latest)).utf8))
    precondition(writes.map { $0.0 } == [11, 11, 13, 13])
    stream.surface("%4", tag: 12, live: false, cursor: false)
    stream.surface("%4", tag: 13, live: true, cursor: false)
    precondition(writes.last?.1 == Data("\u{1b}[?25l".utf8))
    _ = stream.push(Data("%output %4 prompt\\033[?1049h\n".utf8))
    precondition(writes.last?.1 == Data("prompt\u{1b}[?1049h\u{1b}[=1;1u\u{1b}[?25l".utf8))
    _ = stream.push(Data("%output %4 \\342\n%output %4 \\202\\254\\033[?2\n%output %4 5h\n".utf8))
    precondition(writes.suffix(3).flatMap { $0.1 } == Array("€\u{1b}[?25h\u{1b}[?25l".utf8))
    stream.surface("%4", tag: 13, live: true, cursor: true)
    precondition(writes.last?.1 == Data("\u{1b}[?25h".utf8))
    for pause in [1000, 2000, 4000, 8000, 16000, 30000, 30000] {
      let read = try capture(13)
      let result = stream.push(Data((reply(read[0]) + reply("not a command", mine: false) + reply(ok: false) + reply(read[1])).utf8))
      precondition(result.last?["retryAfterMs"] as? Int == pause && result.count == 2)
    }
    print("PASS direct capture, reply order, output before and after the screen, hidden and superseded Surfaces, retries")
  }
}
