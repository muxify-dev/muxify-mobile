import Foundation
import PaneCore
import TmuxPanes

enum LaneBridge {
  private typealias Record = [String: Any]
  private typealias Split = SplitLane
  private enum Invalid: Error { case event }

  static func step(_ request: String) throws -> String {
    guard let record = try JSONSerialization.jsonObject(with: Data(request.utf8)) as? Record,
          let lane = record["lane"] as? String else { throw Invalid.event }
    let reply: Record
    switch lane {
    case "split": reply = try split(record)
    case "say", "write": reply = try write(record, say: lane == "say")
    case "edit": reply = try edit(record)
    default: throw Invalid.event
    }
    return String(decoding: try JSONSerialization.data(withJSONObject: reply), as: UTF8.self)
  }

  // TypeScript keeps the original answer and error. Swift uses the phase and the event kind.
  private static func write(_ record: Record, say: Bool) throws -> Record {
    let state: SayLane.State
    switch record["phase"] as? String {
    case "queued": state = .queued
    case "first": state = .started(.sending(.first))
    case "second": state = .started(.sending(.second))
    case "in-doubt": state = .started(.ended(.inDoubt(.failure)))
    case "answered": state = .started(.ended(.answered))
    case "thrown": state = .started(.ended(.thrown))
    default: throw Invalid.event
    }
    let event: LaneEvent<SayLane.Event>
    switch record["event"] as? String {
    case "turn": event = .input(.turn)
    case "connected": event = .connected
    case "lost": event = .lost
    case "answered": event = .input(.write(.answered))
    case "deadline": event = .input(.write(.deadline))
    case "failed": event = .input(.write(.failed))
    case "channel-ended": event = .input(.write(.channelEnded))
    default: throw Invalid.event
    }
    let effects: [WriteLane.Effect]
    if say {
      effects = SayLane.step(state, event).effects
    } else {
      guard case .started(let entry) = state else { throw Invalid.event }
      let input: LaneEvent<WriteLane.Event>
      switch event {
      case .lost: input = .lost
      case .connected: input = .connected
      case .input(.write(let change)): input = .input(change)
      case .input(.turn): throw Invalid.event
      }
      effects = WriteLane.step(entry, input).effects
    }
    switch effects.first {
    case nil: return ["kind": "same"]
    case .send(let attempt): return ["kind": "send", "tries": attempt.rawValue]
    case .settled(.answered): return ["kind": "answered"]
    case .settled(.thrown): return ["kind": "thrown"]
    case .settled(.inDoubt(let why)): return ["kind": "in-doubt", "why": why.rawValue]
    }
  }

  private static func edit(_ record: Record) throws -> Record {
    let state: EditLane.State
    switch record["phase"] as? String {
    case "waiting": state = .waiting
    case "sending": state = .sending
    case "answered": state = .ended(.answered)
    case "refused": state = .ended(.refused)
    default: throw Invalid.event
    }
    let event: LaneEvent<EditLane.Event>
    switch record["event"] as? String {
    case "connected": event = .connected
    case "lost": event = .lost
    case "answered": event = .input(.answered)
    case "refused": event = .input(.refused)
    case "channel-ended": event = .input(.channelEnded)
    default: throw Invalid.event
    }
    let next = EditLane.step(state, event).state
    if next == state { return ["kind": "same"] }
    switch next {
    case .waiting: return ["kind": "waiting"]
    case .sending: return ["kind": "send"]
    case .ended(.answered): return ["kind": "answered"]
    case .ended(.refused): return ["kind": "refused"]
    }
  }

  private static func split(_ record: Record) throws -> Record {
    guard let next = record["nextOp"] as? Int,
          let phase = record["phase"] as? Record,
          let event = record["event"] as? Record else { throw Invalid.event }
    let current: Split.Phase
    switch phase["kind"] as? String {
    case "idle": current = .idle
    case "waiting": current = .waiting(try sent(phase))
    case "verifying": current = .verifying(try sent(phase))
    case "sending":
      current = .sending(try sent(phase), again: phase["again"] as? Bool == true, doubt: phase["doubt"] as? Bool == true)
    case "kept": current = .kept(try sent(phase))
    case "checking": current = .checking(try sent(phase))
    default: throw Invalid.event
    }
    guard let now = record["now"] as? Int else { throw Invalid.event }
    let result = Split.step(.init(nextOp: next, phase: current), try input(event), at: .milliseconds(now))
    var out: Record
    switch result.state.phase {
    case .idle: out = ["kind": "idle"]
    case .waiting(let sent): out = ["kind": "waiting", "sent": encode(sent)]
    case .verifying(let sent): out = ["kind": "verifying", "sent": encode(sent)]
    case .kept(let sent): out = ["kind": "kept", "sent": encode(sent)]
    case .checking(let sent): out = ["kind": "checking", "sent": encode(sent)]
    case .sending(let sent, let again, let doubt):
      out = ["kind": "sending", "sent": encode(sent), "again": again]
      if doubt { out["doubt"] = true }
    }
    return ["nextOp": result.state.nextOp, "phase": out, "effects": result.effects.map(effect)]
  }

  private static func encode(_ sent: Split.Sent) -> Record {
    let verb = sent.verb == .newWindow ? ["kind": "new-window"] : ["kind": "split", "direction": sent.verb.rawValue]
    return ["op": sent.op, "session": sent.session, "verb": verb, "guarded": sent.guarded,
            "tappedAt": Int((sent.tappedAt / .milliseconds(1)).rounded()),
            "serverPid": (sent.serverPID as Any?) ?? NSNull()]
  }

  private static func verb(_ record: Record) throws -> Split.Verb {
    guard let value = record["verb"] as? Record else { throw Invalid.event }
    if value["kind"] as? String == "new-window" { return .newWindow }
    switch value["direction"] as? String {
    case "right": return .right
    case "down": return .down
    default: throw Invalid.event
    }
  }

  private static func sent(_ phase: Record) throws -> Split.Sent {
    guard let value = phase["sent"] as? Record, let op = value["op"] as? Int,
          let session = value["session"] as? String, let guarded = value["guarded"] as? Bool else { throw Invalid.event }
    guard let tappedAt = value["tappedAt"] as? Int else { throw Invalid.event }
    return Split.Sent(op: op, verb: try verb(value), session: session, guarded: guarded,
                      serverPID: value["serverPid"] as? Int, tappedAt: .milliseconds(tappedAt))
  }

  private static func input(_ event: Record) throws -> LaneEvent<Split.Event> {
    switch event["kind"] as? String {
    case "lost": return .lost
    case "connected": return .connected
    case "deadline":
      guard let op = event["op"] as? Int else { throw Invalid.event }
      return .input(.deadline(op: op))
    case "expired":
      guard let op = event["op"] as? Int else { throw Invalid.event }
      return .input(.expired(op: op))
    case "tapped":
      guard let session = event["session"] as? String, let guarded = event["guarded"] as? Bool else { throw Invalid.event }
      let at = (event["tappedAt"] as? Int).map { Duration.milliseconds($0) }
      return .input(.tapped(try verb(event), session: session, guarded: guarded, serverPID: event["serverPid"] as? Int,
                            connected: event["connected"] as? Bool ?? true, tappedAt: at))
    case "answered":
      guard let answer = event["answer"] as? Record else { throw Invalid.event }
      switch answer["kind"] as? String {
      case "gone": return .input(.answered(.gone))
      case "failed":
        guard let error = answer["error"] as? String else { throw Invalid.event }
        return .input(.answered(.failed(error)))
      case "read":
        guard let held = answer["held"] as? Int, let pid = answer["serverPid"] as? Int else { throw Invalid.event }
        return .input(.answered(.read(held: held, serverPID: pid, error: answer["error"] as? String,
                                     made: answer["madePane"] as? String, active: answer["activePane"] as? String)))
      default: throw Invalid.event
      }
    default: throw Invalid.event
    }
  }

  private static func effect(_ effect: Split.Effect) -> Record {
    switch effect {
    case .send(let sent): return ["kind": "send", "sent": encode(sent)]
    case .read(let sent): return ["kind": "read", "sent": encode(sent)]
    case .doubt(let op): return ["kind": "doubt", "op": op, "reason": "tmux did not answer in time"]
    case .settled(let op, let outcome):
      let answer: Record
      switch outcome {
      case .waits: answer = ["kind": "waits"]
      case .made(let pane): answer = ["kind": "made", "paneId": pane]
      case .dropped(let reason): answer = ["kind": "dropped", "reason": reason]
      case .refused(let error): answer = ["kind": "refused", "error": error]
      }
      return ["kind": "settled", "op": op, "outcome": answer]
    }
  }
}
