# The Terminal View's Composer is the message bar of the Chat View

Decided on 2026-12-19, as decision D10 (B) of the native-drift planning page. It changes one consequence of
[ADR 0046](0046-the-chat-view-docks-the-composer.md): "the Terminal View's Composer sets neither and stays as it was".

## Problem

`ComposerPanel` had two looks. Docked in the Chat View, it was a message bar as iOS draws one. Opened from Compose in
the Terminal View, it was a card: a 12 pt "Message · Pane %3" heading, a field 92 points high, and a row of text
buttons Paste, Photos, Files and Send. An iOS app does not put a row of text buttons under a text field, and a user who
changes views saw the same Draft in two different inputs.

## Decision

- **One message bar in both views.** A round ＋ opens the native menu with Photos, Files and Paste, in the order of the
  Chat View. The field holds the Attachments above its text, and the round button in its corner is Send when there is
  something to send, and Cancel during an upload. Stop shows only in the Chat View, as before.
- **In the Terminal View the field grows to three lines, then scrolls.** The Chat View's field grows to ten. The
  terminal stays in sight above a long Draft, and the Window does not change size, because the keyboard and the
  Composer never resize it ([ADR 0008](0008-the-keyboard-does-not-resize-the-window.md)).
- **The empty field names its Pane in the Terminal View:** "Message to Pane %3". The Terminal View can show more than
  one Pane, so the user must know which one gets the message. The Chat View's field still says "Message": the chat
  above names what it answers.
- **Not changed:** the Draft per Pane, the held-key row (Discard, Compose, Send) above the bar, the keyboard rules
  (the Terminal View's Composer takes the keyboard when it opens, ↩ makes a new line and ⌘↩ is Send), the Key Row and
  the Edge Drawer. The native field is the same; the Terminal View now sets its placeholder and reported height too.

## Considered Options

- **Keep the card with its text buttons (D10 A).** Rejected: it is the one input of the app that is not the iOS input.
- **A caption over the bar with the Pane's name.** Rejected: it is a line of text on every Composer, also while the
  user types, where the placeholder says it without a line of its own.
- **Three lines high from the start.** Rejected: a one-line command then leaves two empty lines over the terminal.

## Consequences

- `ComposerPanel` draws one layout. `docked` now only says that the Composer is the Chat View's: ↩ sends, the field
  grows to ten lines, Stop is on offer, and the screen gets the user's keyboard acts.
- While the field holds text, the Terminal View's Composer does not name its Pane. The active Pane is the one with
  the focus in the terminal above.
