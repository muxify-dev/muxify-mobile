# Topics

A Topic groups Sessions under a title and a Note. The user makes one with New Topic, changes it with Edit Topic, adds a Session at a folder, wakes a Dormant Topic with Reopen or Start Fresh, and acts on Topic cards from the Card menu. Unread on visit clears the Unread marks of a Topic the user opens.

Suites: `edit-topic` `add-session` `wake-topic` `topic-actions` `unread-on-visit` `request-resend` `one-list` `one-list-ipad` `order-wait` `order-wait-ipad` `insert-above`

## Sub-features

- `request-resend` makes one Topic when the answer to New Topic is lost, and gives one message at the Agent when the answer to a Say is lost (`request-resend`).
- `edit-topic` opens a live Topic and changes its title and Note, then Settles it from Options (`edit-topic`).
- `add-session` adds a Session to an Empty Topic at a folder whose name has spaces (`add-session`).
- `wake-topic` wakes a Dormant Topic with Reopen (`wake-topic`).
- `card-menu` runs the long-press menu, Mark as Read and Unread, Move, Unbench, Settle, Pin, Unpin and Forget (`topic-actions`).
- `one-list` shows the cards of two Hosts as one list, moves a card next to a card of the other Host with a sort key, and hides a Host (`one-list`, and on the iPad `one-list-ipad`). It needs a Host CLI with sort keys: `MUXIFY_HOST_CLI_DIR`.
- `order-wait` keeps a Host's reorder of a card on screen behind the pill "N changes · Show" until Show or until the user leaves Home (the pill moves no row, also mid-list), and shows a reorder of cards below the screen by itself (`order-wait`, and on the iPad `order-wait-ipad`). It needs a Host CLI with sort keys: `MUXIFY_HOST_CLI_DIR`.
- `unread-on-visit` clears Unread when the user opens a Topic (`unread-on-visit`).

## How to get to it (user POV)

- On Home, press `New`, then `New Topic`.
- Long-press a Topic card.
- Open a Topic, then press its Edit button.

## Driving it with the e2e harness

Preconditions:

- The baseline in `README.md` holds.
- Each suite seeds its Topics with the sandbox's `muxify topic` commands.

- **Run the Edit Topic suite.** Run `scripts/ios-sim run iphone -- bash e2e/run.sh edit-topic`. The line reads `PASS edit-topic`.
- **Make a Topic.** Press `role=button label="New"`, then `role=button label="New Topic"`. `wait 'label="Topic title"'`.
- **Prove the Host has it.** After the phone saves, the suite reads the Topic back through the sandbox's `muxify` and compares the title, the Note and the Tags it kept: Mobile sends no Tag write.

## Gotchas

- `topic-actions` is long, about 440 s (measured, 3 runs). Run it only for Card menu changes.
- `edit-topic` failed 8 of 19 runs in the history (measured). A failure there is a bug to find, not noise.
- An .ad replay change runs through its `.sh`. `pick-suites.py` names it.
