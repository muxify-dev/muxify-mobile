import Foundation
import TmuxPanes

/// Expo maps Data to Uint8Array. Output and reply lines can contain any byte.
struct ControlStream {
  private var parser = ControlModeParser()

  mutating func push(_ bytes: Data) -> [[String: Any]] {
    parser.feedRecords(bytes).compactMap(Self.event)
  }

  private static func event(_ record: ControlRecord) -> [String: Any]? {
    switch record {
    case let .reply(number, ok, mine, lines):
      return ["kind": "reply", "id": number, "ok": ok, "mine": mine, "lines": lines]
    case let .output(pane, bytes):
      return ["kind": "output", "pane": pane.rawValue, "bytes": bytes]
    case let .layout(window, full, visible, flags):
      return ["kind": "layout-change", "window": window.rawValue, "layout": full,
              "visibleLayout": visible, "flags": flags]
    case let .activePane(window, pane):
      return ["kind": "window-pane-changed", "window": window.rawValue, "pane": pane.rawValue]
    case let .exit(reason):
      return ["kind": "exit", "reason": reason ?? ""]
    case .paused, .continued:
      return nil
    case let .other(line):
      return ControlNotice(line).map(notice)
    }
  }

  private static func notice(_ value: ControlNotice) -> [String: Any] {
    switch value {
    case let .text(text):
      return ["kind": "notice", "text": text]
    case .sessionsChanged:
      return ["kind": "sessions-changed"]
    case let .sessionChanged(session, name):
      return ["kind": "session-changed", "session": session, "name": name]
    case let .sessionRenamed(session, name):
      return ["kind": "session-renamed", "session": session, "name": name]
    case let .sessionWindowChanged(session, window):
      return ["kind": "session-window-changed", "session": session, "window": window.rawValue]
    case let .windowAdded(window, linked):
      return ["kind": linked ? "window-add" : "unlinked-window-add", "window": window.rawValue]
    case let .windowClosed(window, linked):
      return ["kind": linked ? "window-close" : "unlinked-window-close", "window": window.rawValue]
    case let .windowRenamed(window, linked, name):
      return ["kind": linked ? "window-renamed" : "unlinked-window-renamed",
              "window": window.rawValue, "name": name]
    case let .paneModeChanged(pane):
      return ["kind": "pane-mode-changed", "pane": pane.rawValue]
    case let .clientDetached(client):
      return ["kind": "client-detached", "client": client]
    case let .clientSessionChanged(client, session, name):
      return ["kind": "client-session-changed", "client": client, "session": session, "name": name]
    }
  }
}
