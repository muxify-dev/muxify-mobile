# The Chat View docks the Composer

Decided on 2026-11-29, in Gleb's review of mobile issue 02. It changes interaction choice 2 of [ADR 0045](0045-the-chat-view-takes-the-surfaces-place-and-a-header-icon-switches-it.md), "No keyboard in the Chat View".

The first build of the Chat View was read only. To answer the Agent, the user switched to the Terminal View. Gleb said that a chat is where he types: "I should just have an input and chat in the chat mode all the way". A native text field gives what the terminal cannot, such as autocomplete and dictation. He called it "a compose mode on steroids".

- **The Composer is docked at the bottom of the Chat View**, always there while the Chat View shows. It is the same Composer that Compose opens in the Terminal View: the same Draft per Pane, the same Attachments (Photos, Files, paste), the same held keys and the same Send. Text started in the Chat View is in the Composer of the Terminal View, and the reverse.
- **Send goes through the Outbox**, as every Composer Send does ([ADR 0022](0022-every-pane-input-goes-through-the-outbox.md)): a paste, bracketed when the program asked for it, and one Enter, in one Batch. There is no new way into the Agent, such as an Adapter verb.
- **The sent text shows as a user bubble only when the Agent writes it to its Transcript.** Changed by [ADR 0048](0048-the-chat-view-shows-a-sent-message-at-once.md): the Chat View shows a sent message at once as a Pending Message, until the Transcript has it. What follows was the first build. The Chat View draws Entries, and the Draft empties when tmux confirms the Send. The phone draws no bubble of its own.
- **Send is off while an Approval is open**, with "Answer the Approval first", and the Draft stays. A Send then would paste into the Agent's own dialog and press Enter on it. One rule, `sendOffReason` in `src/chat/send-off.ts`, decides it from the Pane's feed: an open Approval, or the `head` Status `blocked`.
- **The keyboard comes from a tap.** The docked Composer does not take the keyboard when the Chat View shows, so a switch to the Chat View does not raise it. The Keyboard Intent stays as it was ([ADR 0039](0039-only-the-active-pane-holds-the-keyboard.md)). After a Send, the Composer takes the keyboard back, because the text field gave it up while the message was in the Lane.
- **A hardware keyboard types into the docked Composer.** A hardware keyboard always wants the active Pane, and in the Chat View the Composer is the Pane's input. `keyboardTarget` has a `composer` target for it. A sheet, a Selection or the Edge Drawer over the Chat View still holds input itself.

## Considered Options

- **A second input of its own for the Chat View**, a one-line chat field. Rejected: two inputs for one Pane would have two Drafts, or one Draft with two sets of rules for Attachments and held keys.
- **An Adapter `say` verb that the Host gives to the Agent.** Rejected: the Outbox already makes a Send arrive one time across a break, and a new path would need that guarantee again.
- **The Composer as a sheet over the Chat View.** Rejected: a sheet hides the chat the user answers, and needs a tap to open before each message.
- **Send while an Approval is open, and let the Agent sort it out.** Rejected: Claude Code and Codex read the paste as keys of the dialog, and Enter picks an option.

## Consequences

- The Composer, opened from Options in the Terminal View, and the docked one are one component, `ComposerPanel`, with a `docked` mode and no keyboard when it mounts. Gleb asked that the docked one be "a usual input from the perspective of iOS", so it is a message bar and not the Terminal View's card. It has no heading and no Pane number: the chat above names what it answers. A round ＋ opens a native menu with Photos, Files and Paste. The field says "Message" while it is empty, starts one line high, grows to five lines and then scrolls, and holds the Attachments above its text. A round Send with an up arrow, in the accent colour, shows only when there is text or an Attachment, and is dimmed while Send is off. The native text field got a placeholder and a reported height for this; the Terminal View's Composer sets neither and stays as it was. Changed by [ADR 0095](0095-the-terminal-views-composer-is-the-message-bar.md): the Terminal View's Composer is the same message bar. The Terminal Screen draws it in the same place, between the content area and the Key Row, so the keyboard clearance of the Key Row also keeps the Composer and the chat's last row above the keyboard.
- In the Chat View, Compose in Options and the Grip action put the cursor in the docked Composer, and the Keyboard item raises or lowers the keyboard on it.
- The held-keys card does not show while the Composer shows: the Composer shows its Pane's held keys, as it did in the Terminal View.
- Issues 04 and 05 extend `sendOffReason` when they add the Approval cards. They keep the rule in that one place.
- The Send-off rule applies to the docked Composer only. In the Terminal View the user sees the dialog, and the Composer there works as before.

## Amendment, 2026-12-04: the docked Composer takes the keyboard by the Pane's rule

The decision that "the keyboard comes from a tap" is changed. In the Terminal View, the Pane's Surface takes the keyboard when the Keyboard Intent is `up` or a physical keyboard is in use ([ADR 0043](0043-one-keyboard-snapshot-and-one-rule.md)). The Chat View now follows the same rule, with the docked Composer in the place of the Surface.

- **`targetFor` in `src/domain/keyboard.ts`** returns `composer` in the Chat View when the intent is `up` or a physical keyboard is in use, and `none` when neither is. A sheet, a Selection, the Edge Drawer or an answer sheet still gives `elsewhere`, and the plan gives the keyboard back to the Composer when it closes.
- **A switch between the Terminal View and the Chat View keeps the keyboard.** The keyboard moves between the Pane and the Composer. A Chat View that opens with the intent `up` has the cursor in the Composer.
- **The Keyboard Intent follows the user's acts on the docked Composer.** The native field says when the user put the keyboard up (a tap) or took it down (the hide key, a drag down) with `onKeyboardUser`. It does not say it for the app's own focus and blur: the lock during a Send, the focus after a Send or a picker, and the focus that the plan asks for. The Keyboard item and Compose in the Chat View set the intent as well. A change of the keyboard while something else has input is the system's, so it is not a wish and the intent stays.
- **Not changed:** a hardware keyboard types into the Composer, as before, and the Terminal View's Composer, opened from Options, takes the keyboard when it opens.

## Amendment, 2026-12-05: one writer, and the keyboard on open

[ADR 0057](0057-one-writer-for-the-keyboard-and-an-intent-that-settles-on-open.md) changes two things above. The Composer, and the native field after a lock, no longer focus the field after a Send: the Composer asks the screen's keyboard rule again, and only that rule focuses. A Session opens with the Intent `onOpen`, so the Chat View of an Agent with a conversation opens with no keyboard, and the Chat View of a new Agent with an empty conversation opens with the cursor in the Composer.
