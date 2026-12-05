import XCTest

/// The UI half of e2e/chat-view-keys.sh, compiled into agent-device's runner.
///
/// ⇧⌘C switches the active Pane between its Chat View and its Terminal View,
/// a printable key in the Chat View types into its docked Composer, and there ↩
/// sends the Draft while ⇧↩ and ⌥↩ make a new line.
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

  /// The first key of a hardware keyboard comes before any field has the keys. The app holds it and types
  /// it into the Composer that takes the keys, so no key is lost, and the order is kept.
  func testFirstKeyTypesIntoTheDockedComposer() throws {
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

    // Nothing has the keys: the first key, and the one right after it, go to the buffer.
    for key in ["h", "i"] { app.typeKey(key, modifierFlags: []) }
    let typed = NSPredicate(format: "value ==[c] 'hi'")
    let wait = expectation(for: typed, evaluatedWith: composer)
    XCTAssertEqual(XCTWaiter().wait(for: [wait], timeout: 10), .completed,
                   "the first keys were lost on the way to the docked Composer: \(String(describing: composer.value))")
  }

  /// ↩ sends the Draft: the field empties and the text is a bubble in the chat.
  func testEnterSendsTheDraft() throws {
    let composer = openDockedComposer()
    typeKeys("enter sends")
    waitFor(composer, "value ENDSWITH[c] 'enter sends'", "the keys did not reach the docked Composer")
    app.typeKey("\r", modifierFlags: [])
    waitFor(composer, "value == ''", "↩ did not send the Draft")
    let bubble = app.staticTexts.containing(NSPredicate(format: "label CONTAINS[c] 'enter sends'")).firstMatch
    XCTAssert(bubble.waitForExistence(timeout: 10), "the sent text is not in the chat")
  }

  /// ⇧↩ and ⌥↩ make a new line and send nothing.
  func testShiftEnterMakesANewLine() throws {
    let composer = openDockedComposer()
    typeKeys("one")
    app.typeKey("\r", modifierFlags: [.shift])
    typeKeys("two")
    app.typeKey("\r", modifierFlags: [.option])
    typeKeys("three")
    waitFor(composer, "value ENDSWITH[c] 'one\ntwo\nthree'", "⇧↩ or ⌥↩ did not make a new line")
    // absence: a send would empty the field within this time.
    sleep(2)
    XCTAssert(value(composer).hasSuffix("three"), "⇧↩ or ⌥↩ sent the Draft: \(value(composer))")
  }

  /// ↩ in an empty or blank field sends nothing and adds no line.
  func testEnterInAnEmptyFieldSendsNothing() throws {
    let composer = openDockedComposer()
    app.typeKey("\r", modifierFlags: [])
    typeKeys(" ")
    app.typeKey("\r", modifierFlags: [])
    // absence: a new line or a send would change the field within this time.
    sleep(2)
    XCTAssertEqual(value(composer), " ", "↩ in a blank field changed it")
    XCTAssertFalse(app.descendants(matching: .any)["chat-pending"].exists, "↩ sent a blank Draft")
  }

  /// While an input method composes, ↩ confirms its text and sends nothing; the next ↩ sends.
  /// e2e/chat-view-keys.sh runs this one with the Japanese Romaji keyboard only.
  func testEnterConfirmsTheInputMethod() throws {
    let composer = openDockedComposer()
    typeKeys("ka")
    app.typeKey("\r", modifierFlags: [])
    waitFor(composer, "value == 'か'", "the input method did not compose か")
    // absence: a send would empty the field within this time.
    sleep(2)
    XCTAssertEqual(value(composer), "か", "↩ that confirmed the input method sent the Draft")
    app.typeKey("\r", modifierFlags: [])
    waitFor(composer, "value == ''", "↩ after the input method did not send the Draft")
  }

  /// Opens Topic Ship in the Chat View and gives its docked Composer the keys.
  private func openDockedComposer() -> XCUIElement {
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
    // The keys that follow go to the Composer: the app holds the first one until the Composer takes the keys.
    return composer
  }

  private func typeKeys(_ text: String) {
    for key in text { app.typeKey(String(key), modifierFlags: []) }
  }

  private func value(_ element: XCUIElement) -> String { element.value as? String ?? "" }

  private func waitFor(_ element: XCUIElement, _ format: String, _ message: String) {
    let wait = expectation(for: NSPredicate(format: format), evaluatedWith: element)
    XCTAssertEqual(XCTWaiter().wait(for: [wait], timeout: 10), .completed, "\(message): \(value(element))")
  }
}
