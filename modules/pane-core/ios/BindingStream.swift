import Foundation
import TmuxPanes

/// Reads typed keys as a tmux Client does: in the prefix table after the prefix, in the root table before it. It says
/// which keys belong together as one binding, and which ones are for the program.
struct BindingStream {
  private typealias Record = [String: Any]

  private struct Waiting {
    let keys: [TmuxKey]
    let table: String
    let pane: String
    let since: Double
  }

  private var table = KeyTable(listKeys: "", prefixes: [])
  /// In milliseconds. 0 for an option that this tmux does not have.
  private var prefixTimeout = 0.0
  private var repeatTime = 0.0
  private var initialRepeatTime = 0.0
  private var waiting: Waiting?
  private var repeating: (table: String, until: Double)?

  enum Invalid: Error { case request }

  mutating func step(_ request: String) throws -> String {
    guard let record = try JSONSerialization.jsonObject(with: Data(request.utf8)) as? Record else { throw Invalid.request }
    let answer: Record
    switch record["kind"] as? String {
    case "tables":
      guard let keys = record["listKeys"] as? String, let options = record["options"] as? [String], options.count == 6
      else { throw Invalid.request }
      table = KeyTable(listKeys: keys, prefixes: Array(options[..<2]), start: options[5])
      (prefixTimeout, repeatTime, initialRepeatTime) =
        (Double(options[2]) ?? 0, Double(options[3]) ?? 0, Double(options[4]) ?? 0)
      answer = [:]
    case "forget":
      waiting = nil
      repeating = nil
      answer = [:]
    case "key":
      guard let name = record["name"] as? String, let pane = record["paneId"] as? String,
            let now = record["now"] as? Double else { throw Invalid.request }
      if let key = Self.key(name) {
        answer = typed(key, into: pane, at: now)
      } else {
        waiting = nil
        answer = ["kind": "plain"]
      }
    default: throw Invalid.request
    }
    return String(decoding: try JSONSerialization.data(withJSONObject: answer), as: UTF8.self)
  }

  private mutating func typed(_ key: TmuxKey, into pane: String, at now: Double) -> Record {
    // As tmux: a prefix that waited too long is forgotten, and this key is read on its own. Another Pane is another sequence.
    if let first = waiting, first.pane != pane
      || (first.table == "prefix" && prefixTimeout > 0 && now - first.since > prefixTimeout) { waiting = nil }
    var place = waiting?.table ?? table.start
    var repeats = false
    let repeated = repeating
    repeating = nil
    if waiting == nil, let repeated, now < repeated.until, case .repeats = table.next(after: key, in: repeated.table) {
      (place, repeats) = (repeated.table, true)
    }
    let next = table.next(after: key, in: place)
    let keys = (waiting?.keys ?? []) + [key]
    // tmux looks for the prefix before it looks for a binding of the same key.
    if next != .waits("prefix"), let command = table.opensTmuxScreen(key, table: place) {
      waiting = nil
      return ["kind": "screen", "command": command]
    }
    if case .waits(let other) = next {
      waiting = Waiting(keys: keys, table: other, pane: pane, since: now)
      return ["kind": "waits"]
    }
    waiting = nil
    if case .repeats(let other) = next {
      let first = place != repeated?.table && initialRepeatTime > 0
      repeating = (other, now + (first ? initialRepeatTime : repeatTime))
    }
    guard keys.count > 1 || repeats || table.binds(key) else { return ["kind": "plain"] }
    return ["kind": "binding", "keys": keys.map(\.name)]
  }

  /// The key that `name` names. `TmuxKey` has no initializer for a name, because on the Mac an event makes each key.
  private static func key(_ name: String) -> TmuxKey? {
    var rest = Substring(name)
    var flags: TmuxKey.Modifiers = []
    let prefixes: [(String, TmuxKey.Modifiers)] = [("C-", .control), ("M-", .option), ("S-", .shift)]
    for (prefix, flag) in prefixes where rest.count > 2 && rest.hasPrefix(prefix) {
      rest = rest.dropFirst(2)
      flags.insert(flag)
    }
    if let special = specials[String(rest)] { return TmuxKey(special: special, modifiers: flags) }
    if rest == "BTab" { return TmuxKey(special: .tab, modifiers: flags.union(.shift)) }
    if rest == "Space" { return TmuxKey(character: " ", modifiers: flags) }
    if rest.first == "F", let number = Int(rest.dropFirst()) { return TmuxKey(special: .function(number), modifiers: flags) }
    return TmuxKey(character: String(rest), modifiers: flags)
  }

  private static let specials: [String: TmuxKey.Special] = [
    "Enter": .enter, "Tab": .tab, "BSpace": .backspace, "Escape": .escape,
    "Up": .up, "Down": .down, "Left": .left, "Right": .right,
    "Home": .home, "End": .end, "PPage": .pageUp, "NPage": .pageDown, "IC": .insert, "DC": .delete,
  ]
}
