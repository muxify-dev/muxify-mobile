import Foundation
import PaneCore
import TmuxPanes

struct SwitchStream {
  private static let limitMs = 250
  private static let expiryMs = 2000
  private var machine = PaneSwitch(limit: .milliseconds(limitMs))
  private let input = SwitchInput(limit: .milliseconds(expiryMs))

  private struct Request: Decodable {
    let event: String
    let active: PaneID?
    let drawn: Bool?
    let allVisibleDrawn: Bool?
    let count: Int?
    let mouse: Bool?
    let expiryPending: Bool?
  }

  private struct Response: Encodable {
    var actions: [String] = []
    var release: String?
    let limitMs = SwitchStream.limitMs
    let expiryMs = SwitchStream.expiryMs
  }

  private enum Failure: Error { case invalidEvent }

  mutating func step(_ request: String) throws -> String {
    let event = try JSONDecoder().decode(Request.self, from: Data(request.utf8))
    var result = Response()
    let actions: [PaneSwitch.Action]
    switch event.event {
    case "pick": actions = machine.handle(.pick)
    case "deadline": actions = machine.handle(.deadline)
    case "cancel": actions = machine.handle(.cancel)
    case "progress":
      guard let active = event.active, let drawn = event.drawn, let ready = event.allVisibleDrawn else {
        throw Failure.invalidEvent
      }
      actions = machine.handle(.progress(active: active, drawn: drawn, allVisibleDrawn: ready))
    case "input":
      guard let count = event.count, let mouse = event.mouse, let pending = event.expiryPending else {
        throw Failure.invalidEvent
      }
      // The caller holds the batch. The switch needs only its kind and never sees the text.
      let batch: PaneEntry<Int> = mouse ? .mouse(Data()) : .keys([count])
      switch input.receive(batch, expiryPending: pending) {
      case .ignore: result.actions = ["ignore"]
      case .hold: result.actions = ["hold"]
      case .startExpiry: result.actions = ["startExpiry"]
      }
      actions = []
    default: throw Failure.invalidEvent
    }
    for action in actions {
      switch action {
      case .dimOld: result.actions.append("dimOld")
      case .discardStaged: result.actions.append("discardStaged")
      case .reveal: result.actions.append("reveal")
      case .releaseInput(let pane):
        result.actions.append("releaseInput")
        result.release = pane.rawValue
      case .drawn: result.actions.append("drawn")
      case .cancel: result.actions.append("cancel")
      }
    }
    return String(decoding: try JSONEncoder().encode(result), as: UTF8.self)
  }
}

struct SwitchAnimation {
  let firstPassMs = LoadingAnimation.firstPassMilliseconds
  private let animation: LoadingAnimation

  init() {
    var random = SystemRandomNumberGenerator()
    animation = .pick(using: &random)
  }

  func frame(_ elapsedMs: Double, _ columns: Int, _ rows: Int, _ reduceMotion: Bool) -> String {
    let time = Duration.milliseconds(elapsedMs)
    return reduceMotion
      ? LoadingAnimation.still(at: time, columns: columns, rows: rows)
      : animation.presentationFrame(at: time, columns: columns, rows: rows)
  }
}
