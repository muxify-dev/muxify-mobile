import Foundation
import PaneCore

@main
struct SwitchStreamTests {
  struct Result: Decodable {
    let actions: [String]
    let release: String?
    let limitMs: Int
    let expiryMs: Int
  }

  static func main() throws {
    var stream = SwitchStream()
    func step(_ request: String) throws -> Result {
      let result = try stream.step(request)
      return try JSONDecoder().decode(Result.self, from: Data(result.utf8))
    }
    let pick = try step(#"{"event":"pick"}"#)
    precondition(pick.actions == ["dimOld"] && pick.limitMs > 0 && pick.expiryMs > pick.limitMs)
    let held = try step(#"{"event":"input","count":1,"mouse":false,"expiryPending":false}"#)
    precondition(held.actions == ["startExpiry"])
    let next = try step(#"{"event":"input","count":2,"mouse":false,"expiryPending":true}"#)
    precondition(next.actions == ["hold"])
    let mouse = try step(#"{"event":"input","count":1,"mouse":true,"expiryPending":true}"#)
    precondition(mouse.actions == ["ignore"])
    let stale = try step(#"{"event":"pick"}"#)
    precondition(stale.actions == ["discardStaged"])
    let slow = try step(#"{"event":"deadline"}"#)
    precondition(slow.actions == ["reveal"])
    let ready = try step(#"{"event":"progress","active":"%3","drawn":true,"allVisibleDrawn":true}"#)
    precondition(ready.actions == ["releaseInput", "drawn"] && ready.release == "%3")
    _ = try step(#"{"event":"pick"}"#)
    let cancelled = try step(#"{"event":"cancel"}"#)
    precondition(cancelled.actions == ["cancel"])
    let late = try step(#"{"event":"progress","active":"%4","drawn":true,"allVisibleDrawn":true}"#)
    precondition(late.actions.isEmpty && late.release == nil)

    let animation = SwitchAnimation()
    for ms in [0, 400, 800] {
      let still = animation.frame(Double(ms), 34, 13, true)
      precondition(still == LoadingAnimation.still(at: .milliseconds(ms)))
    }
    precondition(animation.frame(123, 34, 13, false) == animation.frame(123, 34, 13, false))
    precondition(animation.frame(123, 10, 2, true).count == 10)
    print("PASS switch, input expiry, cancel, Reduce Motion and narrow Pane")
  }
}
