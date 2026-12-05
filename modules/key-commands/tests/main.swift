import Foundation

// Tests for HeldKeys.swift, the buffer of the first hardware key.
// Run with `pnpm test:held-keys`. No simulator is needed: the buffer has no UIKit.

func key(_ text: String, modifiers: UInt = 0, code: Int = 4) -> HeldKey {
  HeldKey(characters: text, charactersIgnoringModifiers: text.lowercased(), modifiers: modifiers, keyCode: code)
}

var failures = 0
func check(_ name: String, _ ok: Bool) {
  print("\(ok ? "ok  " : "FAIL") \(name)")
  if !ok { failures += 1 }
}

let a = key("a")
let b = key("b")
let control: UInt = 1 << 18
let shift: UInt = 1 << 17

do {
  var buffer = HeldKeyBuffer()
  buffer.hold(a, at: 10)
  buffer.hold(b, at: 10.2)
  check("a key waits and comes back in the order pressed", buffer.take(at: 10.5) == [a, b])
  check("a key is taken once", buffer.take(at: 10.6).isEmpty)
}

do {
  var buffer = HeldKeyBuffer()
  buffer.hold(a, at: 10)
  check("a key at the limit is still replayed", buffer.take(at: 11) == [a])
}

do {
  var buffer = HeldKeyBuffer()
  buffer.hold(a, at: 10)
  buffer.hold(b, at: 10.8)
  check("only the keys past the limit are dropped", buffer.take(at: 11.5) == [b])
}

do {
  var buffer = HeldKeyBuffer()
  buffer.hold(a, at: 10)
  check("a key past the limit is dropped", buffer.take(at: 11.01).isEmpty)
}

do {
  var buffer = HeldKeyBuffer()
  for _ in 0..<(HeldKeyBuffer.capacity + 10) { buffer.hold(a, at: 10) }
  buffer.hold(b, at: 10)
  let taken = buffer.take(at: 10)
  check("a held key does not grow the buffer past its capacity", taken.count == HeldKeyBuffer.capacity && taken.last == b)
}

check("a typed key is held when no input has the keys", HeldKeyBuffer.holds(a, inputHasKeys: false))
check("a key is not held when an input has the keys", !HeldKeyBuffer.holds(a, inputHasKeys: true))
check("a command chord is not held: the Keyboard Shortcut has it", !HeldKeyBuffer.holds(key("d", modifiers: HeldKey.command), inputHasKeys: false))
check("control and a letter is held", HeldKeyBuffer.holds(key("\u{03}", modifiers: control), inputHasKeys: false))
check("shift and a letter is held", HeldKeyBuffer.holds(key("A", modifiers: shift), inputHasKeys: false))
check("a modifier on its own types nothing: not held", !HeldKeyBuffer.holds(key("", modifiers: control, code: 224), inputHasKeys: false))

check("a payload carries the key as Foundation values", {
  let payload = key("a", modifiers: shift, code: 4).payload
  return payload["characters"] as? String == "a" && payload["modifiers"] as? Int == Int(shift) && payload["keyCode"] as? Int == 4
}())

if failures > 0 {
  print("\(failures) failed")
  exit(1)
}
print("all passed")
