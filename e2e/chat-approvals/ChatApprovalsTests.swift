import XCTest

/// One tap of e2e/chat-approvals.sh, compiled into agent-device's runner by e2e/lib/xcui.sh.
///
/// agent-device's press probes each text input of the screen before it taps, about 0.85 s each. With the long plan's
/// card up, the chat holds about 60 (React Native's selectable Text is a TextView to XCUITest), so the press ran out
/// of the runner's 30 s. Here one query finds the button by its identifier. The app is already up: the test does not
/// launch it.
final class ChatApprovalsTests: XCTestCase {
  func testApproveInTerminal() throws {
    let app = XCUIApplication(bundleIdentifier: "dev.muxify.app")
    let button = app.buttons["approval-option-terminal"]
    XCTAssert(button.waitForExistence(timeout: 10), "no Approve in Terminal on the screen")
    button.tap()
  }
}
