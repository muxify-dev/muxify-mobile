# One writer for the keyboard, an Intent that settles on open, and the first key held

Decided on 2026-12-05, with Gleb, after the keyboard in the Terminal View and the Chat View behaved in ways that no one rule explained. It changes [ADR 0043](0043-one-keyboard-snapshot-and-one-rule.md) and [ADR 0046](0046-the-chat-view-docks-the-composer.md) where they say who moves the keyboard and how a Session starts.

Four parts of the code moved the keyboard, and they did not agree. The plan's effect in the Terminal Screen focused the Surface. A second effect blurred the Surfaces in the Chat View. A third focused the docked Composer after 150 ms. The Composer panel and the native field focused the field again after a Send or a picker. The Keyboard button, a tap on a Pane and Compose focused as well. Each one was right alone. Together they raced, and a blur could take the keyboard from a focus that came before it.

## Decision

- **One writer.** Only the plan's effect in `src/app/terminal.tsx` calls `focus` or `blur` on a Surface or on the Composer's field. Every other part of the screen sets the Keyboard Intent, or asks the effect again. The Composer panel does not focus its field: after a Send, a picker or a preview it calls `onWantsFocusAgain`, which counts one more ask. The effect then runs, and it focuses the field only if the plan's target is the Composer. The native field does not take the keys back after a lock, as it did.
- **The Keyboard button reads the Intent, not the Surface.** It does not ask the native side whether a field has the keys. It sets the Intent the other way from how the keyboard shows, and the plan moves the keyboard.
- **The Intent on open depends on what opens.** `KeyboardIntent` has a third value, `onOpen`: a Session opened, and the first answer of its active Pane's feed has not said yet what the user will do. It plans as `down`. `openIntent` in `src/domain/keyboard.ts` turns the feed into the answer. A new Agent with an empty conversation is `up`: the user will write. An Agent with a conversation is `down`: the user will read. No Agent, no Host Server and a failed feed are `down`. A feed that has not answered in `UNDECIDED_LIMIT_MS` is `down`. `Attach.settleOpen` changes the Intent only while it is `onOpen`, so a user act that came first wins, and the first answer is the only one.
- **A new Attach starts `onOpen`, and so does a Session switch.** The holder sets `onOpen` on a switch of Session in the same Host. Before, the Intent of the Session before it leaked into the next one. A request from a Session or Pane that the phone made still opens `up`. Back, a return from the background, a reconnect, a switch of view and a change of Pane inside the Session are not opens, and they keep the Intent. A change of Status later never moves the keyboard.
- **The first key of a physical keyboard is held and replayed.** The first key proves that the keyboard is in use, and the plan then moves the keyboard to an input. That key reached no input, so it was lost. The app's `sendEvent` hook now holds a key press when no text input is the first responder, and it is not a command chord. The input that becomes first responder (the Composer's field, the terminal Surface) tells the app, takes the held keys, and types them as it types its own. A key older than one second is dropped. `HeldKeyBuffer` is a pure Swift type with a test script, `scripts/test-held-keys.sh`. The Surface is in the `expo-libghostty` patch. The input and the hook share only a notification name and plain Foundation values.

## Considered Options

- **Keep `down` as the start, and let each screen raise the keyboard for a new Agent.** Rejected: that is a second writer of the Intent, and it needs the feed at the same time as the plan.
- **A flag beside the Intent for "just opened".** Rejected: two values that must agree. The Intent is the one fact, and `onOpen` is one of its values.
- **Focus again from the native field, after a lock.** Rejected: it is a writer the plan cannot see, and it took the keyboard while the user had taken it down.
- **Drop the first key.** What was done before. Rejected: it loses the first letter of a message typed on a physical keyboard.

## Consequences

- An Agent Session that the user opens to read does not raise the keyboard, and a new one has the cursor in the Composer.
- Code that needs the keyboard sets the Intent and calls `askKeyboardAgain`. It does not call `focus`. A new caller of `focus` outside the plan's effect is a bug.
- The Keyboard button in the Composer that Options opens has its own state, because that Composer has no Intent of the Attach.
- The `PaneView` has no `focusKeyboard`, `toggleKeyboard` or `keyboardFocused`, and the Surface seam has no `isFocused`.

## Amendment, 2026-12-09: the plan reaches a Surface as a prop, and the old Surface stays until the new one has the keyboard

A split of a zoomed Pane took the system keyboard down for 0.07 to 0.3 s. A key that the user typed in that time was lost. For this reason, the e2e suite `split-focus` failed in 9 of 10 runs on the iPhone.

The cause is in UIKit and Fabric:

- UIKit hides the keyboard when its first responder leaves the window. It also does this when a new first responder comes in the same native pass. The log of the device showed the old view resign in `__UIViewWillBeRemovedFromSuperview` and the new view become first responder 60 ms later in the same `performTransaction`. The keyboard went down and came back 270 ms later.
- Fabric removes views before it inserts views in one transaction, and it puts React commits that come quickly into one transaction. Thus a mount that keeps the old Surface for one more React commit does not help.

Decision:

- **The plan is still the one source.** `keyboardPlan` decides the target, as before. No other code decides which input has the keyboard.
- **A Surface gets the target as its `keyboard` prop, not as a call.** `surfaceKeyboard(target, paneId)` gives each Surface `take`, `give` or `keep`. The target's Surface takes. The Surface of another Pane keeps: the target's Surface takes first responder from it, and a `give` that came first would take the keyboard down. When the target is `none` or the docked Composer, each Surface gives. When input is elsewhere, each Surface keeps. The prop also has `asked`, the count of `askKeyboardAgain`. A new count applies the hold again.
- **The Surface applies the prop natively, and says when it took the keyboard.** The patch of `expo-libghostty` applies each change of the prop, and applies `take` again in `didMoveToWindow`. After a `take`, the Surface sends `onKeyboardTaken`.
- **The old Surface leaves after the new one took the keyboard.** The Terminal Screen keeps the slot of the Surface that last sent `onKeyboardTaken`. When that Pane is no longer on screen and another Surface is the target, `keyboardHandOver` keeps the old Surface mounted, out of sight and with no swipe. The new Surface takes first responder from it while it is still in the window, so the first responder is never nil. When the new Surface sends `onKeyboardTaken`, the old Surface unmounts.
- **The effect moves only the Composer's field.** It calls `focus` and `blur` on that field, as before, and it writes the Log lines `keyboard: focus` and `keyboard: blur`. The Surface seam (`PaneSurface`) and the `expo-libghostty` view have no `focus`, `blur` or `isFocused` now.

Consequences:

- Code that needs the keyboard still sets the Intent and calls `askKeyboardAgain`. A Surface takes first responder only by its prop, by a tap (ADR 0039), or by its Selection Layer (ADR 0014).
- For one native round trip after a zoomed split, two Surfaces are mounted. The old one is out of sight and gets no input. If the new Surface cannot take the keyboard, it sends `onKeyboardTaken` with `taken: false`. The old Surface unmounts also then, so that it does not stay mounted with no end, and the Log has the line `keyboard: Surface for <pane> was refused it`.
- `e2e/split-focus.sh` reads the app's Log. It fails when the software keyboard goes down after the tap on Split →.
