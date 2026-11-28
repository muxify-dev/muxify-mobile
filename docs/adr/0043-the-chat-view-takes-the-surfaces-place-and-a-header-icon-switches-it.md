# The Chat View takes the Surface's place, and a Header icon switches it

Decided on 2026-11-28, before the build, in the Chat View proposal. The Host Server side is in the desktop repository: its ADR 0106 (Chat Adapters and the Conversation Feed) and ADR 0107 (Approvals through the `PermissionRequest` hook).

The phone shows an Agent's Pane as a Chat View: the Entries as a native chat, and its Approvals as cards that the user answers. The user said "chat by default, terminal when I need control". So the Chat View is a second way to show the same Pane, not a new screen.

- **The Chat View takes the Surface's place in the Terminal Screen.** The Header, Pane Swipe, the Grip and its Fan, the Edge Drawer and Go to stay as they are. The tmux attach stays up behind the Chat View, so the switch back to the Terminal View is at once.
- **Every Pane where an Agent runs opens in the Chat View.** The app keeps the user's switch per Pane, in memory.
- **An icon in the Header switches the view**, left of Options: `>_` in the Chat View, a speech bubble in the Terminal View. One visible tap, in the place where the Web View already shows its own page actions. A Grip action, a toggle in Options and a ⌘ chord do the same, as for every Pane action.
- **The Chat View reads the Conversation Feed.** It asks for the Entries after the last index it has, so a return from the background costs only what it missed. A Pane shown in the Chat View counts as a visit. Entries stay in memory only, and never go in the Log ([ADR 0010](0010-the-log-is-the-users-to-carry.md)).
- **An Approval card offers only what the Agent allows.** A Claude Code plan offers "Change the plan…" and "Approve in Terminal". A Codex question offers only "Answer in Terminal". While a Chat View holds a Codex Approval, the Terminal View of that Pane shows "Approval open in the Chat View · Answer here".

## Considered Options

- **A Grip tap switches the view.** The quickest for the thumb. Rejected: [ADR 0042](0042-the-grip-is-a-round-button-whose-hold-opens-a-fan-of-grip-actions.md) keeps a Grip tap empty on purpose.
- **Only a Grip action, Options and ⌘.** No new chrome. Rejected: the user switches often, and each of these takes two steps.
- **Two rows per Agent Pane in the Edge Drawer and the Title Sheet**, "Chat" and "Terminal", as a Window lists its Browser Tabs. Rejected: three steps for a switch the user makes often.
- **A gesture, such as a three-finger tap.** Rejected: nothing on screen shows it, and a double-tap on the terminal clashes with the taps that raise the keyboard.
- **A Setting per Agent kind for the first view.** Rejected for now: the per-Pane switch covers it, and a Setting can come later.
