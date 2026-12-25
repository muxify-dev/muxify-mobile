import XCTest

/// The UI half of e2e/command-keys.sh, compiled into agent-device's runner.
///
/// The chords go in from a hardware keyboard (`typeKey`), the one way to send
/// a hardware key to the simulator. The Key Row sends its ⌘ chords through the
/// same native module, and e2e/key-row.sh presses them. One test, one launch:
/// under XCUITest a second launch of the app can hang. What only tmux can
/// tell, the shell checks: `host(step)` writes "<number> <step>" to
/// $MUXIFY_KEYS_DIR/step and waits for the shell's verdict in
/// $MUXIFY_KEYS_DIR/ack-<number>.
final class CommandKeysTests: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "dev.muxify.app")
  private lazy var dir = ProcessInfo.processInfo.environment["MUXIFY_KEYS_DIR"] ?? ""

  override func setUp() {
    continueAfterFailure = false
    skipAnimationsEndedNotice()
  }

  func testChordsFromAHardwareKeyboard() throws {
    attach()
    // `typeKey` needs the Pane to have the focus. Where iOS reports no
    // hardware keyboard the Key Row shows, and its Keyboard button raises the
    // software keyboard on the Pane.
    let keyRowShown = app.buttons.matching(NSPredicate(format: "label == 'command'")).firstMatch
      .waitForExistence(timeout: 5)
    if keyRowShown {
      // The open focused the Pane for the hardware keyboard that the simulator
      // says is connected. The full keyboard that rose proved that stale, so
      // the Key Row shows and the keyboard goes down. A keyboard seen now is
      // about to go, and a ⌘D with no first responder also opens React
      // Native's Dev Menu.
      let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: app.keyboards.firstMatch)
      wait(for: [gone], timeout: 10)
      focusPane()
    }
    hardwareKeyboard()
  }

  private func hardwareKeyboard() {
    warmUpKeyboard()
    host("fresh")
    hardware("d")
    host("two-panes")

    host("active-pane-1")
    shifted("]")
    host("active-pane-0")
    shifted("[")
    host("active-pane-1")

    hardware(",")
    XCTAssert(app.navigationBars["Settings"].waitForExistence(timeout: 10), "⌘, opened no Settings")
    rebindSplitRight(to: "e")
    back()
    hardware("[")
    XCTAssert(app.descendants(matching: .any)["pane-command"].waitForExistence(timeout: 10), "⌘[ did not go back from Settings")
    host("fresh")
    hardware("d")
    host("one-pane")
    hardware("e")
    host("two-panes")

    host("fresh-with-scrollback")
    hardware("k")
    host("cleared")

    host("typed")
    focusPane()
    hardware(XCUIKeyboardKey.leftArrow.rawValue)
    type("X")
    host("x-at-line-start")

    // A key that types nothing goes to the Pane without ⌘ too.
    host("typed")
    bare(XCUIKeyboardKey.leftArrow.rawValue)
    type("X")
    host("x-before-last")
    host("typed")
    bare(XCUIKeyboardKey.upArrow.rawValue)
    host("history-recalled")

    hardware("[")
    XCTAssert(app.descendants(matching: .any)["Session 0"].waitForExistence(timeout: 10), "⌘[ did not go back to the Host Screen")
  }

  /// Two keys that do nothing at an empty prompt, before the first chord that a step checks. Without them the second key
  /// of a launch at times never reaches the app: 5 of 40 runs lost it, and 0 of 70 runs with them (#188).
  private func warmUpKeyboard() {
    for _ in 0..<2 {
      waitUntilStill()
      app.typeKey(XCUIKeyboardKey.leftArrow.rawValue, modifierFlags: [])
      sleep(2)
    }
  }

  /// Stops XCUITest's wait for UIKit's notice that all animations ended, which it makes before and after each event. At
  /// times the notice never comes after the software keyboard moved, although nothing moves: then each event waits 60 s,
  /// and a pass took 752 s. XCUITest still waits for the main run loop, and `waitUntilStill` for the screen.
  private func skipAnimationsEndedNotice() {
    guard let process = NSClassFromString("XCUIApplicationProcess"),
      let supported = class_getInstanceMethod(process, NSSelectorFromString("_supportsAnimationsIdleNotifications"))
    else { return }
    let no: @convention(block) (NSObject) -> Bool = { _ in false }
    method_setImplementation(supported, imp_implementationWithBlock(no))
  }

  /// Waits until the app's UiStateWatch has said for 200 ms that nothing moves, at most 10 s, as e2e/lib/agent-device.sh
  /// does before each call.
  private func waitUntilStill() {
    let file = ProcessInfo.processInfo.environment["MUXIFY_UI_STATE"] ?? ""
    let deadline = Date().addingTimeInterval(10)
    while Date() < deadline {
      let words = ((try? String(contentsOfFile: file, encoding: .utf8)) ?? "").split(whereSeparator: \.isWhitespace)
      guard words.count > 1, let since = Double(words[1]) else { return }
      if words[0] == "quiet", Date().timeIntervalSince1970 * 1000 - since >= 200 { return }
      usleep(50_000)
    }
  }

  private var steps: Int {
    get { Int((try? String(contentsOfFile: "\(dir)/count", encoding: .utf8)) ?? "0") ?? 0 }
    set { try? String(newValue).write(toFile: "\(dir)/count", atomically: true, encoding: .utf8) }
  }

  private var presses: Int {
    get { Int((try? String(contentsOfFile: "\(dir)/presses", encoding: .utf8)) ?? "0") ?? 0 }
    set { try? String(newValue).write(toFile: "\(dir)/presses", atomically: true, encoding: .utf8) }
  }

  private func attach() {
    XCTAssertFalse(dir.isEmpty, "MUXIFY_KEYS_DIR is not set")
    app.launch()
    let hostSection = app.descendants(matching: .any)["Home view"]
    let pane = app.descendants(matching: .any)["pane-command"]
    // Reconnect on start can open the last Session by itself.
    if pane.waitForExistence(timeout: 8) { return }
    if !hostSection.waitForExistence(timeout: 30) {
      try? app.debugDescription.write(toFile: "\(dir)/screen.txt", atomically: true, encoding: .utf8)
      XCTFail("no Dev Host on Home; the screen is in screen.txt")
    }
    let session = app.descendants(matching: .any)["Session 0"]
    XCTAssert(session.waitForExistence(timeout: 20), "no Session 0")
    session.tap()
    XCTAssert(app.descendants(matching: .any)["pane-command"].waitForExistence(timeout: 20), "the Attach never connected")
  }

  private func hardware(_ key: String) { press(key, .command) }

  private func shifted(_ key: String) { press(key, [.command, .shift]) }

  /// Counts each press in `presses`, so that the shell can tell a press that
  /// never got to the app from a chord that did the wrong thing.
  private func press(_ key: String, _ modifiers: XCUIElement.KeyModifierFlags) {
    waitUntilStill()
    app.typeKey(key, modifierFlags: modifiers)
    presses += 1
    sleep(1)
  }

  /// Settings takes the focus, and `typeText` needs the Pane to have it.
  private func focusPane() {
    waitUntilStill()
    if app.keyboards.count == 0 {
      app.buttons.matching(NSPredicate(format: "label == 'Keyboard'")).firstMatch.tap()
      XCTAssert(app.keyboards.firstMatch.waitForExistence(timeout: 10), "the Keyboard button raised no keyboard")
    }
  }

  private func type(_ text: String) {
    waitUntilStill()
    app.typeText(text)
  }

  private func bare(_ key: String) { press(key, []) }

  private func back() {
    waitUntilStill()
    app.navigationBars.buttons.element(boundBy: 0).tap()
    sleep(1)
  }

  /// From Settings: records ⌘<key> for Split right.
  private func rebindSplitRight(to key: String) {
    let row = app.buttons["Keyboard Shortcuts"]
    // The form makes its rows as they scroll into view.
    for _ in 0..<5 where !row.exists {
      app.swipeUp()
    }
    XCTAssert(row.waitForExistence(timeout: 5), "no Keyboard Shortcuts in Settings")
    waitUntilStill()
    row.tap()
    let splitRight = app.buttons["Split right, ⌘D"]
    XCTAssert(splitRight.waitForExistence(timeout: 10), "no Split right, ⌘D")
    waitUntilStill()
    splitRight.tap()
    sleep(1)
    // ⌘, is Open Settings everywhere, so the recorder only gets it if the
    // Keyboard Shortcuts step aside while it listens.
    app.typeKey(",", modifierFlags: .command)
    // The note is in red under the Split right row, on screen with it.
    XCTAssert(
      app.staticTexts["⌘, is Open Settings."].waitForExistence(timeout: 10),
      "the recorder did not get ⌘,"
    )
    XCTAssert(app.navigationBars["Keyboard Shortcuts"].exists, "⌘, left the recorder")
    app.typeKey(key, modifierFlags: .command)
    let rebound = app.buttons["Split right, ⌘\(key.uppercased())"]
    XCTAssert(rebound.waitForExistence(timeout: 10), "the recorder did not take ⌘\(key)")
  }

  private func host(_ step: String) {
    steps += 1
    let number = steps
    let ack = "\(dir)/ack-\(number)"
    XCTAssertNoThrow(try "\(number) \(step)".write(toFile: "\(dir)/step", atomically: true, encoding: .utf8))
    let deadline = Date().addingTimeInterval(30)
    while Date() < deadline {
      if let verdict = try? String(contentsOfFile: ack, encoding: .utf8) {
        XCTAssertEqual(verdict, "ok", "\(step): \(verdict)")
        return
      }
      usleep(200_000)
    }
    XCTFail("\(step): the shell gave no verdict")
  }
}
