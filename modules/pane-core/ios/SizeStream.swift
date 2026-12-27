import Foundation
import PaneCore
import TmuxPanes

struct SizeStream {
  private struct Grid: Codable {
    let cols: Int
    let rows: Int
  }

  private struct Request: Decodable {
    let event: String
    let grid: Grid?
    let force: Bool?
    let landed: Bool?
  }

  private enum Failure: Error { case invalidEvent }
  private var sizing = WindowSizing(interval: .zero)
  private var inFlight = false
  private var pending: Grid?

  mutating func step(_ request: String) throws -> String {
    let input = try JSONDecoder().decode(Request.self, from: Data(request.utf8))
    switch input.event {
    case "command":
      guard let grid = input.grid else { throw Failure.invalidEvent }
      return TmuxPaneMachine.clientSize(columns: grid.cols, rows: grid.rows)
    case "request":
      if input.force == true { sizing = WindowSizing(interval: .zero) }
      pending = input.grid
    case "settle":
      inFlight = false
      if input.landed != true { sizing = WindowSizing(interval: .zero) }
      sizing.elapsed()
    default: throw Failure.invalidEvent
    }
    guard !inFlight, let grid = pending else { return "null" }
    pending = nil
    guard sizing.fit(columns: grid.cols, rows: grid.rows) != .none else { return "null" }
    inFlight = true
    return String(decoding: try JSONEncoder().encode(grid), as: UTF8.self)
  }
}
