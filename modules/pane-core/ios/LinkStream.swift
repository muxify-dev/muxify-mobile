import Foundation
import PaneCore

struct LinkStream {
  private var watch = LinkWatch()

  private static func milliseconds(_ value: Duration) -> Int {
    Int((value / .milliseconds(1)).rounded())
  }

  private static func cause(_ kind: String) -> DisconnectCause {
    switch kind {
    case "transport-lost": return .init(.transportLost)
    case "host-unreachable": return .init(.hostUnreachable)
    case "authentication": return .init(.authentication)
    case "host-key": return .init(.hostKey)
    case "tmux-unavailable": return .init(.serverMissing)
    case "session-ended": return .init(.sessionEnded)
    case "user-closed": return .init(.userClosed)
    default: return .init(.unknown)
    }
  }

  // A new snapshot keeps the Link that a screen already shows unchanged.
  mutating func step(from previous: LinkStream, request: String) throws -> String {
    guard let record = try JSONSerialization.jsonObject(with: Data(request.utf8)) as? [String: Any],
          let event = record["event"] as? String else { throw CocoaError(.coderReadCorrupt) }
    let now = record["now"] as? Double ?? 0
    let luck = record["luck"] as? Double ?? 0.5
    watch = previous.watch
    let result: [String: Any]
    if event == "limits" {
      result = ["grace": Self.milliseconds(LinkWatch.grace),
                "ask": Self.milliseconds(LinkWatch.askAfter),
                "report": Self.milliseconds(LinkWatch.reportAfter),
                "delays": LinkWatch.delays.map(Self.milliseconds),
                "replace": (0...2).map { Self.milliseconds(LinkWatch.replaceAfter(failures: $0)) }]
    } else {
      let at = Duration.milliseconds(now)
      let input: LinkWatch.Event
      switch event {
      case "try": input = .tryNow
      case "act": input = .userActed
      case "wake": input = .wake
      default: input = .closed(Self.cause(event))
      }
      _ = watch.handle(input, at: at, luck: luck)
      switch watch.state {
      case .up: result = ["kind": "up"]
      case .suspect(let retry): result = ["kind": "suspect", "retryAt": Self.milliseconds(retry)]
      case .down(let retry): result = ["kind": "down", "retryAt": Self.milliseconds(retry)]
      case .refused: result = ["kind": "refused"]
      }
    }
    return String(decoding: try JSONSerialization.data(withJSONObject: result), as: UTF8.self)
  }
}
