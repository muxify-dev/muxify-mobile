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

  /// The keys that come before any field has them, and ⇧⌘C. The first keys are held and typed into the Composer
  /// that takes the keys, so no key is lost, none is doubled and the order is kept. Then ⇧⌘C switches the Chat View
  /// and the Terminal View, and back.
  /// This one burst also proves a printable key and the first key, which two tests of their own proved before.
  func testKeysBeforeFocusAndTheSwitchViewChord() throws {
    let composer = openDockedComposer(tapping: false)
    typeKeys("enter sends")
    waitFor(composer, "value ==[c] 'enter sends'", "the burst was lost, doubled or out of order")
    // absence: a doubled or late key would change the field within this time.
    sleep(2)
    XCTAssertEqual(value(composer).lowercased(), "enter sends", "the burst changed after it was typed")

    let toTerminal = app.buttons["Terminal View"]
    let toChat = app.buttons["Chat View"]
    app.typeKey("c", modifierFlags: [.command, .shift])
    XCTAssert(toChat.waitForExistence(timeout: 10), "⇧⌘C did not switch to the Terminal View")
    XCTAssertFalse(toTerminal.exists, "the Header still offers the Terminal View")

    app.typeKey("c", modifierFlags: [.command, .shift])
    XCTAssert(toTerminal.waitForExistence(timeout: 10), "⇧⌘C did not switch back to the Chat View")
  }

  /// ⇧↩ and ⌥↩ make a new line and send nothing; then ↩ sends the Draft: the field empties and the text is a
  /// bubble in the chat.
  /// Jest proves ↩ in an empty or blank field (src/composer/composer-panel.test.tsx, "sends the docked Draft on a
  /// hardware ↩, and nothing for an empty or blank one").
  func testShiftEnterMakesANewLineAndEnterSends() throws {
    let composer = openDockedComposer()
    typeKeys("one")
    app.typeKey("\n", modifierFlags: [.shift])
    typeKeys("two")
    app.typeKey("\n", modifierFlags: [.option])
    typeKeys("three")
    // The text goes in as an argument: a raw newline in the format string does not parse.
    let lines = NSPredicate(format: "value ENDSWITH[c] %@", "one\ntwo\nthree")
    let wait = expectation(for: lines, evaluatedWith: composer)
    XCTAssertEqual(XCTWaiter().wait(for: [wait], timeout: 10), .completed, "⇧↩ or ⌥↩ did not make a new line: \(value(composer))")
    // absence: a send would empty the field within this time.
    sleep(2)
    // The field capitalises the first letter of each line.
    XCTAssert(value(composer).lowercased().hasSuffix("three"), "⇧↩ or ⌥↩ sent the Draft: \(value(composer))")

    app.typeKey("\n", modifierFlags: [])
    waitFor(composer, "value == ''", "↩ did not send the Draft")
    let bubble = app.descendants(matching: .any).containing(NSPredicate(format: "label CONTAINS[c] 'three'")).firstMatch
    XCTAssert(bubble.waitForExistence(timeout: 10), "the sent text is not in the chat")
  }

  /// While an input method composes, ↩ confirms its text and sends nothing; the next ↩ sends.
  /// e2e/chat-view-keys.sh runs this one with the Japanese Romaji keyboard only.
  func testEnterConfirmsTheInputMethod() throws {
    let composer = openDockedComposer()
    typeKeys("ka")
    app.typeKey("\n", modifierFlags: [])
    waitFor(composer, "value == 'か'", "the input method did not compose か")
    // absence: a send would empty the field within this time.
    sleep(2)
    XCTAssertEqual(value(composer), "か", "↩ that confirmed the input method sent the Draft")
    app.typeKey("\n", modifierFlags: [])
    waitFor(composer, "value == ''", "↩ after the input method did not send the Draft")
  }

  /// Opens Topic Ship in the Chat View and gives its docked Composer the keys.
  private func openDockedComposer(tapping: Bool = true) -> XCUIElement {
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
    guard tapping else { return composer }
    composer.tap()
    waitFor(composer, "hasKeyboardFocus == true", "a tap on the docked Composer did not give it the keys")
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
