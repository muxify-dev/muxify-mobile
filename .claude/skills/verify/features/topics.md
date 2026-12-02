# Topics

A Topic groups Sessions under a title, a Note and Tags. The user makes one with New Topic, changes it with Edit Topic, adds a Session at a folder, wakes a Dormant Topic with Reopen or Start Fresh, and acts on Topic cards from the Card menu. Unread on visit clears the Unread marks of a Topic the user opens.

Suites: `new-topic` `edit-topic` `add-session` `wake-topic` `topic-actions` `topic-screen` `unread-on-visit` `request-resend`
Guards: `src/topics/*` `src/app/new-topic.tsx` `src/app/topic-*.tsx` `src/components/tag-choice.tsx` `src/components/topic-marks.tsx` `src/hooks/use-config-tags.ts` `src/ssh/topic-feed.ts`

## Sub-features

- `new-topic` makes a Topic with a title and the Tag #work from the ＋ menu (`new-topic`).
- `request-resend` makes one Topic when the answer to New Topic is lost (`request-resend`).
- `edit-topic` changes and clears the title, Note and Tags (`edit-topic`).
- `add-session` adds a Session to an Empty Topic at a folder whose name has spaces (`add-session`).
- `wake-topic` wakes Dormant Topics with Reopen and Start Fresh (`wake-topic`).
- `card-menu` runs the long-press menu, the trailing swipe, Move, Unbench, Settle, Pin, Unpin and Forget (`topic-actions`).
- `topic-screen` shows a live Topic and an Empty one (`topic-screen`).
- `unread-on-visit` clears Unread when the user opens a Topic (`unread-on-visit`).

## How to get to it (user POV)

- On the Host Screen, press `New`, then `New Topic`.
- Long-press a Topic card.
- Open a Topic, then press its Edit button.

## Driving it with the e2e harness

Preconditions:

- The baseline in `README.md` holds.
- Each suite seeds its Topics with the sandbox's `muxify topic` commands.

- **Run the Topic screen suite.** Run `ios-sim run iphone -- bash e2e/run.sh topic-screen`. It takes about 30 s (measured, 2 runs). The line reads `PASS topic-screen`.
- **Make a Topic.** Press `role=button label="New"`, then `role=button label="New Topic"`. `wait 'label="Tag #work"'`.
- **Prove the Host has it.** After the phone saves, the suite reads the Topic back through the sandbox's `muxify` and compares the title and Tags.

## Gotchas

- `topic-actions` is long, about 440 s (measured, 3 runs). Run it only for Card menu changes.
- `edit-topic` failed 8 of 19 runs in the history (measured). A failure there is a bug to find, not noise.
- An .ad replay change runs through its `.sh`. `pick-suites.py` names it.
