import Foundation
import PaneCore
import TmuxPanes

struct KeyStream {
  private typealias Lane = KeyLane.Serial
  private typealias Record = [String: Any]
  private var lane = Lane()
  private var pane: PaneID?

  enum Invalid: Error { case event }

  /// A binding goes through the Lane as one key with this in front. The Lane knows no such key, so it takes it for a
  /// risky one and never types it again after a break. No name of a tmux key has a space.
  private static let bindingMark = "-K "

  mutating func step(_ request: String) throws -> String {
    guard let record = try JSONSerialization.jsonObject(with: Data(request.utf8)) as? Record,
          let raw = record["paneId"] as? String, let id = PaneID(rawValue: raw), pane == nil || pane == id,
          let ctx = record["ctx"] as? Record, let now = ctx["now"] as? NSNumber, let next = ctx["nextSeq"] as? Int,
          let limit = ctx["maxBatchBytes"] as? Int, let ttl = ctx["ttlMs"] as? Int,
          let event = record["event"] as? Record else { throw Invalid.event }
    pane = id
    let effects = lane.step(try Self.event(event), on: id, now: now.intValue, next: next, limit: limit, ttl: ttl)
    let phase: Record
    switch lane.phase {
    case .live: phase = ["kind": "live"]
    case .adrift: phase = ["kind": "adrift"]
    case .checking(let crossed): phase = ["kind": "checking", "crossed": crossed]
    }
    let held: [Record] = lane.held.map { ["id": $0.id, "text": $0.text, "at": $0.at, "reason": $0.reason.rawValue] }
    let response: Record = [
      "effects": effects.map(Self.effect), "held": held, "phase": phase,
      "pending": lane.pending, "seq": lane.inFlight?.number as Any, "owed": lane.owed,
    ]
    return String(decoding: try JSONSerialization.data(withJSONObject: response), as: UTF8.self)
  }

  private static func event(_ record: Record) throws -> Lane.Event {
    switch record["kind"] as? String {
    case "connected": return .connected
    case "lost": return .lost
    case "typed": return .typed(try input(record["key"]))
    case "answered": return .answer(try reply(record["result"]))
    case "burned": return .burned(try reply(record["result"]))
    case "released", "taken":
      guard let id = record["id"] as? String else { throw Invalid.event }
      return record["kind"] as? String == "released" ? .release(id) : .take(id)
    case "parked":
      guard let keys = record["keys"] as? [Record] else { throw Invalid.event }
      return .noDestination(try keys.map { try input($0) })
    default: throw Invalid.event
    }
  }

  private static func reply(_ value: Any?) throws -> Lane.Reply {
    if value as? String == "gone" { return .gone }
    guard let record = value as? Record else { throw Invalid.event }
    if record["refused"] != nil { return .refused }
    guard let server = record["serverPid"] as? Int, let pid = record["panePid"] as? Int,
          let program = record["program"] as? String, let guarded = record["refusesCopies"] as? Bool
    else { throw Invalid.event }
    return .mark(PaneMark(number: record["ack"] as? Int ?? 0, serverPID: server, panePID: pid, program: program), guarded: guarded)
  }

  private static func input(_ value: Any?) throws -> Lane.Input {
    guard let record = value as? Record else { throw Invalid.event }
    switch record["kind"] as? String {
    case "clear": return .clear
    case "text":
      guard let bytes = record["bytes"] as? [UInt8] else { throw Invalid.event }
      return record["gesture"] as? Bool == true ? .gesture(bytes) : .bytes(bytes)
    case "paste":
      guard let text = record["text"] as? String else { throw Invalid.event }
      if let id = record["message"] as? String { return .message(id: id, text: text) }
      return .paste(text)
    case "binding":
      guard let keys = record["keys"] as? [String], !keys.isEmpty else { throw Invalid.event }
      return .key(bindingMark + keys.joined(separator: " "), modifiers: nil)
    case "key":
      if let key = record["key"] as? String { return .key(key, modifiers: nil) }
      guard let press = record["key"] as? Record, let key = press["key"] as? String else { throw Invalid.event }
      var flags: TmuxKey.Modifiers = []
      if press["ctrl"] as? Bool == true { flags.insert(.control) }
      if press["alt"] as? Bool == true { flags.insert(.option) }
      if press["shift"] as? Bool == true { flags.insert(.shift) }
      return .key(key, modifiers: flags)
    default: throw Invalid.event
    }
  }

  private static func key(_ input: Lane.Input) -> Record {
    switch input {
    case .clear: return ["kind": "clear"]
    case .bytes(let bytes): return ["kind": "text", "bytes": bytes, "gesture": false]
    case .gesture(let bytes): return ["kind": "text", "bytes": bytes, "gesture": true]
    case .paste(let text): return ["kind": "paste", "text": text, "message": NSNull()]
    case .message(let id, let text): return ["kind": "paste", "text": text, "message": id]
    case .key(let name, nil) where name.hasPrefix(bindingMark):
      return ["kind": "binding", "keys": name.dropFirst(bindingMark.count).components(separatedBy: " ")]
    case .key(let name, nil): return ["kind": "key", "key": name]
    case .key(let name, let flags?):
      let press: Record = ["key": name, "ctrl": flags.contains(.control), "alt": flags.contains(.option), "shift": flags.contains(.shift)]
      return ["kind": "key", "key": press]
    }
  }

  private static func effect(_ effect: Lane.Effect) -> Record {
    switch effect {
    case .read: return ["kind": "read"]
    case .burn(let number): return ["kind": "burn", "seq": number]
    case .deliver(let batch):
      let value: Record = ["seq": batch.number, "key": key(batch.input), "typedAt": batch.at]
      return ["kind": "deliver", "batch": value]
    case .gesturesDropped(let count): return ["kind": "gestures-dropped", "count": count]
    case .dropped(let notice):
      switch notice.what {
      case .keys(let count): return ["kind": "keys", "count": count]
      case .paste: return ["kind": "paste"]
      }
    case .cleared: return ["kind": "cleared"]
    case .delivered(let id): return ["kind": "delivered", "id": id]
    case .taken(let id): return ["kind": "taken", "id": id]
    case .discarded(let id, let reason):
      let why: String
      switch reason {
      case .paneGone: why = "pane-gone"
      case .serverRestarted: why = "server-restarted"
      case .paneReplaced: why = "pane-replaced"
      }
      return ["kind": "discarded", "id": id, "reason": why]
    }
  }
}
