import XCTest

/// The UI half of e2e/chat-view-keys.sh, compiled into agent-device's runner.
///
/// ⇧⌘C switches the active Pane between its Chat View and its Terminal View,
/// and a printable key in the Chat View types into its docked Composer.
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

  /// A printable key in the Chat View types into the Composer docked under it.
  func testPrintableKeyTypesIntoTheDockedComposer() throws {
    app.launch()
    let host = app.descendants(matching: .any)["Host Dev Host"]
    XCTAssert(host.waitForExistence(timeout: 30), "no Dev Host on Home")
    host.tap()
    let ship = app.descendants(matching: .any)["Topic Ship"]
    XCTAssert(ship.waitForExistence(timeout: 20), "no Topic Ship")
    ship.tap()
    XCTAssert(app.buttons["Terminal View"].waitForExistence(timeout: 30), "Ship did not open in the Chat View")
    let composer = app.textViews["composer-input"]
    XCTAssert(composer.waitForExistence(timeout: 10), "the Chat View has no docked Composer")

    // The first key tells the app that a hardware keyboard is there; the Composer takes the keys from then on.
    app.typeKey("q", modifierFlags: [])
    sleep(2)
    for key in ["h", "i"] { app.typeKey(key, modifierFlags: []) }
    // The text field capitalises the first letter, as for any typing.
    let typed = NSPredicate(format: "value ENDSWITH[c] 'hi'")
    let wait = expectation(for: typed, evaluatedWith: composer)
    XCTAssertEqual(XCTWaiter().wait(for: [wait], timeout: 10), .completed,
                   "the keys did not reach the docked Composer: \(String(describing: composer.value))")
  }
}
