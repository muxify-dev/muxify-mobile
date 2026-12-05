import Foundation

/// One key press of a physical keyboard, as the text of it and the modifiers
/// held. `modifiers` is a `UIKeyModifierFlags` raw value and `keyCode` a
/// `UIKeyboardHIDUsage` raw value: plain numbers, so this file has no UIKit and
/// a script on macOS tests it (see `scripts/test-held-keys.sh`).
struct HeldKey: Equatable {
  var characters: String
  var charactersIgnoringModifiers: String
  var modifiers: UInt
  var keyCode: Int

  /// `UIKeyModifierFlags.command`.
  static let command: UInt = 1 << 20

  /// What a replay hands to the input: plain Foundation values, so the input's module needs no type of this one.
  var payload: [String: Any] {
    ["characters": characters, "charactersIgnoringModifiers": charactersIgnoringModifiers, "modifiers": Int(modifiers), "keyCode": keyCode]
  }
}

/// The first hardware key that arrives before any input has the keys.
///
/// The first press of a physical keyboard is what proves it is in use, and the
/// app then moves the keyboard to an input. That key reached no input, so it
/// was lost. The buffer holds it, and the input that becomes first responder
/// takes it and replays it as typed input. A key older than `limit` is the
/// user's own business by then: it is dropped, never typed into a Pane that
/// the user did not see take the keys.
struct HeldKeyBuffer {
  /// How long a key waits for an input.
  static let limit: TimeInterval = 1.0
  /// A key held down repeats; this stops a held key from filling the buffer.
  static let capacity = 64

  private var held: [(key: HeldKey, at: TimeInterval)] = []

  var isEmpty: Bool { held.isEmpty }

  /// Whether a key press is for the buffer: no input has the keys, it is not
  /// a Keyboard Shortcut or another command chord, and it types something (a
  /// modifier on its own does not).
  static func holds(_ key: HeldKey, inputHasKeys: Bool) -> Bool {
    guard !inputHasKeys, key.modifiers & HeldKey.command == 0 else { return false }
    return !key.characters.isEmpty || !key.charactersIgnoringModifiers.isEmpty
  }

  mutating func hold(_ key: HeldKey, at now: TimeInterval) {
    drop(before: now)
    if held.count == Self.capacity { held.removeFirst() }
    held.append((key, now))
  }

  /// The keys that still wait, in the order they were pressed. The buffer is empty after.
  mutating func take(at now: TimeInterval) -> [HeldKey] {
    drop(before: now)
    defer { held.removeAll() }
    return held.map(\.key)
  }

  private mutating func drop(before now: TimeInterval) {
    held.removeAll { now - $0.at > Self.limit }
  }
}
