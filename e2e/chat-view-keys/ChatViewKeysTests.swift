import XCTest

/// The UI half of e2e/chat-view-keys.sh, compiled into agent-device's runner.
///
/// ⇧⌘C switches the active Pane between its Chat View and its Terminal View.
/// XCUITest's `typeKey` is the only way to send a hardware key to the
/// simulator. The Header icon names the view the tap goes to, so the test reads
/// the view from it: "Terminal View" while the Chat View shows.
final class ChatViewKeysTests: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "dev.muxify.app")

  override func setUp() {
    continueAfterFailure = false
  }

  func testSwitchViewChord() throws {
    app.launch()
    let host = app.descendants(matching: .any)["Host Dev Host"]
    XCTAssert(host.waitForExistence(timeout: 30), "no Dev Host on Home")
    host.tap()
    let ship = app.descendants(matching: .any)["Topic Ship"]
    XCTAssert(ship.waitForExistence(timeout: 20), "no Topic Ship")
    ship.tap()
    let toTerminal = app.buttons["Terminal View"]
    let toChat = app.buttons["Chat View"]
    XCTAssert(toTerminal.waitForExistence(timeout: 30), "Ship did not open in the Chat View")

    app.typeKey("c", modifierFlags: [.command, .shift])
    XCTAssert(toChat.waitForExistence(timeout: 10), "⇧⌘C did not switch to the Terminal View")
    XCTAssertFalse(toTerminal.exists, "the Header still offers the Terminal View")

    app.typeKey("c", modifierFlags: [.command, .shift])
    XCTAssert(toTerminal.waitForExistence(timeout: 10), "⇧⌘C did not switch back to the Chat View")
  }
}
