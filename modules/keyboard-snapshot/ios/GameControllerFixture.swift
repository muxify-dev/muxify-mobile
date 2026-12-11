import Foundation

/// GameController's answer, fixed by the e2e sandbox, in a Debug build only.
///
/// The iOS simulator's GameController always reports the Mac's keyboard as
/// connected, while UIKit, with the simulator's "Connect Hardware Keyboard"
/// off, has none and shows the software keyboard. No device says both. The
/// latch then proves the report stale on each open and each split, and the
/// keyboard goes up and down while a suite presses (ADR 0065). The sandbox
/// writes `Documents/muxify-e2e.json` with `{"gameControllerKeyboard": false}`,
/// the answer UIKit already gives, so the app sees what an iPhone with no
/// keyboard sees. Everything after this answer, the latch and the plan, runs as
/// it does on a device. A suite that tests the keyboard boundary gets a file
/// with no `gameControllerKeyboard`.
enum GameControllerFixture {
  /// The fixed answer, or nil when GameController answers for itself.
  static func read() -> Bool? {
    #if DEBUG
    guard
      let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
      let data = try? Data(contentsOf: documents.appendingPathComponent("muxify-e2e.json")),
      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let connected = object["gameControllerKeyboard"] as? Bool
    else { return nil }
    return connected
    #else
    return nil
    #endif
  }
}
