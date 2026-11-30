# An Approval card answers the Agent from the Chat View

Decided on 2026-11-30, for mobile issue 04, from interaction choices 7, 8 and 9 of the Chat View spec and Gleb's answers to the questions of issue 04.

Claude Code stops and asks before it runs a tool, when it has a question, and when it has a plan. Before this, the phone showed only the Status `blocked`, and the user switched to the Terminal View to answer the dialog. The Host now sends each open Approval with its options (contract v2), and an `answer` closes it. The phone draws the Approval as a card in the Chat View.

- **The card draws the options that the Host sends, in their order, with no code per Agent.** Each option has a style, `confirm`, `takes_text` and `to_terminal`, and the card reads only those. Card titles are the Host's `title`. An Approval of a kind the phone does not know is read-only, with "Answer in Terminal". Questions with equal texts stay terminal-only, as the Host sends them: their texts in the body and no questions, because Claude Code keys each answer by its question's text.
- **"Always allow…" takes a second tap within 4 s** (choice 7). The first tap changes the button to "Tap again: Always allow". After 4 s it arms again. It changes settings past this one call, so one tap by mistake must not do it. The card lists what the option changes, from its `effects`, under the buttons.
- **An answer that takes text opens the Answer sheet, not the Composer** (choice 8). The Composer writes into the Pane, and Send is off there while an Approval is open (ADR 0044). The sheet's text goes to the hook only. It is never in the Draft or the Log. While the sheet is open, a hardware keyboard types into it: the sheet counts as input elsewhere for `keyboardTarget`. Without this, a key went to the docked Composer under the sheet.
- **"Other…" shows only when the question takes a typed answer**, and its text goes in `answer.other`. A question that takes several answers can have picks and a typed text together. One question that takes one answer is answered by one tap. Any other set of questions waits for "Send answers".
- **"… in Terminal" sends its answer and then shows the Terminal View** (choice 9), where the Agent's own dialog now waits for the user. The view changes only when the Host took the answer or said that the Approval closed. When the answer fails or is unsure, the Chat View stays, with the card's failure line or Check.
- **The first tap wins.** While an answer runs or is unsure, the card ignores each other tap, also a tap in the same render. The control that sent the answer spins from the tap's render (ADR 0040): an option, a label, "Other…" or "Send answers".
- **The phone watches a Pane only while the Chat View shows it, and only once the feed's `head` says that an Agent runs.** A watching subscription holds the Host's presence file, which tells the hook to wait for the phone. In the Terminal View, the Agent's dialog asks, and the hook ends at once.
- **A refusal of an Approval that closed is not a failure.** The card says "Answered in the terminal" or "Answered in the Chat View", and goes when `approval_closed` comes. A refusal as `unknown` keeps the card open: the card says that the Host does not have the Approval now, and the user can answer again. A Host Server whose watcher has not found the hook yet also says `unknown` while the Approval is open. When the Approval closed, its `approval_closed` removes the card. A lost Connection sends the same `answer` once more with the same Request id (ADR 0020 and 0021).

## Considered Options

- **The Composer for the text of "Deny…" and "Change the plan…".** Rejected: the Composer pastes into the Pane, where the Agent's dialog reads the paste as keys.
- **A confirmation alert for "Always allow…".** Rejected: an alert covers the card that says what the option changes. A second tap on the same place keeps the user's eye on the card.
- **Options mapped by Agent on the phone.** Rejected: each Agent's options would need a phone release. The Host knows the Agent and names the options.

## Consequences

- The chat list lets a button take its first tap while an input has the focus (`keyboardShouldPersistTaps="handled"`). Without it, the first tap on a card button, or on Send of the Answer sheet (a Modal that is still inside the list for touches), only closed the keyboard.
- A long plan shows in a box of at most 40% of the screen that scrolls inside, so the options and the Status row stay on the screen. The box is a list of pieces of 4096 UTF-16 units, and it mounts only the pieces near the box. In the chat list, a list of the same direction is a nested list, which draws a plain View that cannot scroll on iOS. So the box is in a `VirtualizedListContextResetter`, as React Native's Modal does it, and it is a top-level list with its own scroll view.
- The store does not yet put the card under the tool row of its `call`. The card is at the bottom, over the Status row.
- The Thread Screen shows no cards. A sub-agent's Approval shows on its Pane, with the sub-agent's name.
