# The Chat View takes the Surface's place, and a Header icon switches it

> **Changed by [ADR 0049](0049-a-setting-says-which-view-an-agents-pane-opens-in.md):** the setting "Open Agents in the Chat View", off by default, says which view an Agent's Pane opens in. The Header icon switches it with the setting on or off.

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

## Consequences

Decided with the first build (mobile issue 02). Gleb reviews the interaction choices and can change any of them.

- **Markdown is `marked` 18.3.0 with a small renderer of our own** (`src/components/chat-markdown.tsx`), not a native renderer. Step 0 built both on a throwaway route in a Release build on the iPhone 17 simulator (React Native 0.86, New Architecture), 200 rows through the row budget: the native `react-native-enriched-markdown` 1.2.0 had a longest main-thread busy streak of 201 ms and 626 ms busy, `marked` 94 ms and 281 ms; neither had a hang on the Hangs instrument. `marked` adds no native code (the native renderer adds 2.7 MB and a postinstall that downloads assets). Its cost is more JS-thread time in a scroll through every row, and a text selection that stays inside one block. The comparison is in issue 02's Comments.

- **One Pane at a time.** The Chat View shows the active Pane alone and fills the area, as Zoom does. In a Window that is not zoomed, the other Panes are not on screen while it shows, so Unread on visit reads only the active Pane while the Chat View shows. `Attach.chatViewShown` tells the Attach which view shows, and the Panes it left out are read when the Terminal View is back.
- **No keyboard in the Chat View.** Changed by [ADR 0046](0046-the-chat-view-docks-the-composer.md): the Composer is docked under the Chat View, and the user types to the Agent there. What follows was the first build. It holds input as a sheet does ([ADR 0039](0039-only-the-active-pane-holds-the-keyboard.md)): `keyboardTarget` gets `inputElsewhere`, the Surfaces give up the keyboard, and the Key Row hides. A hardware key without ⌘ goes nowhere. The Keyboard Intent stays as it was, so the Terminal View brings the keyboard back if it was up.
- **Pane Swipe on the Chat View.** A horizontal drag is the Pane Swipe through `usePaneSwipe`, with the Surface's thresholds (a quarter of the width, or a flick over 600 points a second). The drag that starts in the back-swipe band stays the back swipe's. A vertical drag scrolls the chat. The Chat View slides with the finger, and the Pane it leaves stays in its Chat View until it is off the screen.
- **⇧⌘C** switches the view ("Switch Chat View and Terminal View"). No other Keyboard Shortcut uses it, and Settings lists it from `KEYBOARD_ACTIONS`.
- **The Status row** is the last row: the mark of the Status and the time since it changed, "working · 2 min". The Host's `head` has no time, so the phone counts from the moment it saw the Status change, and on first sight from the last user turn (working) or the last Entry. With no Status it says "No turn yet".
- **The first view waits for the first `head`.** The Terminal View follows the feed with `watch` off, because the `head` is how the screen learns that an Agent runs in the Pane. Until it comes, a Pane with no choice shows its Terminal View, so a shell Pane never flashes an empty chat. An Agent Pane then switches to the Chat View when the `head` arrives. Changed on 2026-12-07: a Pane that the Host's snapshot names as one where an Agent runs (the Window's `agents`, for every Session) does not wait. It shows the Chat View at once, and its feed watches from the first subscription: "Starting <Agent>…" with Send off while the Agent has not reported (Agent Start), "Loading the conversation" after. When the `head` then says that no Agent runs, the Terminal View shows. A Host that sends no `agents` key is older: for it a Pane that its Topic names as one where an Agent runs (a Pane of a Topic Session) still shows the Chat View at once, and any other Pane waits for the first `head`. The phone declares the `agent-phase` capability, so that the Host's `head` names a starting Agent; to an older phone the Host sends `agent: null` for it. A Pane whose feed ends, or whose Host has no `conversation`, keeps its Terminal View and has no Header icon.
- **The Chat View stays mounted** under the Terminal View once it has shown, unseen and untouched, so the switch back is at once and the scroll place is the one the user left.

