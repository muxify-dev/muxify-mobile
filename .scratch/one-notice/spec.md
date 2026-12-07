# One Screen Notice for every screen

Status: ready

Goal: every screen tells the user about a wait or a problem in the same way. A Screen Notice has a kind, and the kind sets its form, its place, how long it stays, its controls and what the content under it can do. One component draws it. Today each screen draws its own row, card, line or Alert, so the same fault looks different on each screen.

Decisions: mobile ADR 0060 (it changes ADR 0026 and ADR 0040); the proposal page `muxify-mobile-one-banner-proposal.html` (decisions D6 to D14, sections 4 to 6, and "The code enforces D14"). D8 and "Not updated" are postponed.

## The kinds

| Kind | Form and place | When it shows | How it goes | Controls | Content under it |
|---|---|---|---|---|---|
| Wait | Banner at the top, spinner | 0.5 s after the wait starts (D7). A Banner already on screen changes at once. | When the wait ends | None | Usable |
| Blocker | Banner at the top, warning | At once | When the fault clears. No ✕, no swipe (D12). | 1 to 3, the fix: Try again, Reconnect, Check, Edit Host, Go to Host | Dimmed, takes no touch. The Header stays live (D14). |
| Event | Banner at the top, warning | At once | ✕ or a swipe up, or a newer Event of the same source. Never on a timer (D9). | Up to 2 actions and ✕, or up to 3 actions when one of them closes it | Usable |
| Note | Banner at the top, info | At once | After 4 s or on a swipe up (D11) | None | Usable |
| Pointer | Pill at the bottom | Its own rules | Its own rules | One: the tap | Usable |

- **One Banner at a time (D10).** When a screen has more than one candidate, the Banner shows the first in this order: Blocker, Event, Wait, Note. In one kind, the newest wins.
- **A failure is a Blocker only over content that needs the failed source.** When the content under the layer still works without the source, the failure is an Event with Try again and ✕. A failed Topics read is a Blocker on the Topics tab and an Event on the Sessions tab. A failed page of older Chat Entries is an Event. `hostReadNotice` takes `failure: 'blocker' | 'event'` with no default.
- **A sheet is its own screen.** A modal sheet draws over the layer of the screen under it, so the Title Sheet has its own NoticeLayer inside its content, for its Host Problem, its Topics read, its waits and its failed actions. The screen under it draws nothing for the sheet.
- **The layer owns when a Wait began.** A source gives a Wait with a key and a title. NoticeLayer keeps the first time it saw each key, clears it when the key leaves, and counts the 0.5 s from it. A Wait may carry `elapsedFrom` for the seconds of a Host Write that runs.
- **Only Pointers sit at the bottom (D6).** A Pointer is not a Banner, and is not part of the D10 pick. "↓ N new", "Approval waiting ↓" and "40 lines back" stay as they are.
- **A Blocker that runs its fix** shows a spinner, "Trying again…" and the reason under it. Its button is off until the attempt ends.
- **A list moves once.** A list under a Banner gets a top space as tall as the Banner. Its rows move down once when the Banner shows and back once when it goes.

## Shape

Each source keeps its own state: a Host Read, a Host Write, the Host Problem, the Cover, the Held keys. A screen turns the state of its sources into candidate notices, with one helper per source. It gives the candidates to `<NoticeLayer>`, which picks one, times it and draws it.

Rejected: one global notice store that each source writes to. A notice would then have two owners, the source and the store, and the store would keep state that each screen must clear.

### `src/domain/screen-notice.ts` (no React)

```ts
export interface NoticeAction {
  id: string;
  label: string;
  onPress: () => void;
  prominent?: boolean;
  testID?: string;
}

type UpTo3<T> = readonly [] | readonly [T] | readonly [T, T] | readonly [T, T, T];
type OneTo3<T> = readonly [T] | readonly [T, T] | readonly [T, T, T];

export type ScreenNotice =
  | { kind: 'wait'; key: string; title: string; elapsedFrom?: number }
  | { kind: 'blocker'; key: string; title: string; reason?: string; code?: string; actions: OneTo3<NoticeAction>; retrying?: boolean }
  | { kind: 'event'; key: string; title: string; reason?: string; at: number; close: EventClose }
  | { kind: 'note'; key: string; title: string; at: number; onGone: () => void };

/** ✕ and a swipe up call onClose; or one of the actions closes it, and there is no ✕. */
export type EventClose =
  | { by: 'x'; onClose: () => void; actions: readonly [] | readonly [NoticeAction] | readonly [NoticeAction, NoticeAction] }
  | { by: 'action'; actions: OneTo3<NoticeAction> };
```

- A Blocker has no close and needs a fix (D12). A Note has no actions (D11). An Event always has a way to close. `tsc` rejects each of the other forms.
- `pickNotice(candidates, now): ScreenNotice | null` applies D10, the 0.5 s of a Wait and the 4 s of a Note.
- `nextChange(candidates, now): number | null` gives the next time the pick or its words change: a Wait at 0.5 s, a Note at 4 s, the next second of a Wait with `elapsedFrom` after 5 s (`SHOW_ELAPSED_AFTER_S`). NoticeLayer sets one timer through the Clock (`src/lib/clock.ts`) for that time.
- `screenNoticeOf` helpers, one per source, make the common cases right by default:
  - Host Read: running → Wait; failed → Blocker with Try again; on a screen that shows the Host Problem itself, a read that met it gives nothing.
  - Host Write: running → Wait, with seconds after 5 s; failed with no field reasons → Event with Retry and ✕; failed with field reasons → nothing (the fields show them); unsure → Blocker with Check.
  - Host Problem → Blocker with Try again, `retrying` while Try again runs.
  - Cover (content painted): a wait → Wait; a failure → Blocker with the actions of `actionsFor(stop)`.
  - Held keys → Event closed by an action (Send, Move to Composer, Discard). Discarded keys → Event with Move to Composer and ✕.
- The `Notice` type of `src/domain/cover.ts` goes. `coverOf` gives the Cover's candidate notice in its place.

### `src/components/notice-layer.tsx`

```tsx
<NoticeLayer notices={candidates} locked?>{content}</NoticeLayer>
export function useNoticeInset(): number;
```

- It draws the picked notice with `Banner` and `Presence` at the top, with `pointerEvents="box-none"`, so the Banner takes only its own touches.
- Under a Blocker, it wraps the content in a dimmed view with `pointerEvents="none"`. The Header is drawn by the Stack, outside the layer, so it stays live.
- `useNoticeInset()` gives the Banner's height, or 0. A SwiftUI list passes it to the `contentMargins` modifier. A React Native list adds a spacer as tall as it.
- A screen whose content takes no input, whatever the notice, passes `locked`. The Terminal does this for a Session switch. A Cover Wait does not lock (D14).

### `modules/content-margins` (local Expo module)

A SwiftUI `ViewModifier` `contentMargins` with a `top` field. It applies `.contentMargins(.top, top, for: .scrollContent)` on iOS 17 and later. It is registered with `ViewModifierRegistry.register("contentMargins")` in `OnCreate` and unregistered in `OnDestroy`, as the Expo v57 guide "Extending with SwiftUI" shows. The podspec depends on `ExpoUI`. JS gives `contentMargins({ top })` through `createModifier` from `@expo/ui/swift-ui/modifiers`. Expo v57 has no such modifier.

### Enforcement of D14

1. **One owner.** Only NoticeLayer decides what the content under a notice can do.
2. **The type.** The `ScreenNotice` union above.
3. **The lint.** `no-restricted-imports` in `eslint.config.js`: only `src/components/notice-layer.tsx` and `src/components/approval-bar.tsx` (In place) may import `src/components/banner.tsx`. The message names the fix: "Give NoticeLayer a ScreenNotice; it decides what the content under it can do (ADR 0060)."
4. **The tests.** A Jest table test of NoticeLayer, one row per kind: a press on the content arrives under a Wait, an Event and a Note, and does not arrive under a Blocker; a Header button works under every kind. A Jest table test of `pickNotice` and `nextChange` with `createTestClock`. One more step in `e2e/host-problem.sh`: a tap on a dimmed row under the Host Problem opens nothing.

## What changes

PR 1 moves every wait and problem notice into NoticeLayer:

- **Terminal Screen.** The Cover's wait Banner is a Wait, after 0.5 s. The failure card in the middle is a Blocker at the top, with the same actions, over the dimmed content (D13). The Connection Screen stays. The Held keys card moves from over the Key Row to the top, as an Event.
- **Host Screen and Go to.** The status-section rows "Reading Dev Host…", "Checking Topics…", "Checking Sessions…", "Installing Muxify…" and "Updating Muxify…" are Waits. The Host Problem row and the refused row are Blockers with Try again. "Updating…" and "Not updated" stay rows (postponed). Go to's read and write rows are Banners, and the kept rows no longer move down.
- **Sheets.** The Host Write row and the Host Read row at the top of each form are the sheet's Banner: Rename, Edit Topic, Topic form, Session form, Add a Session, New Topic, Move to Topic. `HostWriteRow` and `HostReadRow` are deleted. The hand-made copies go too: `TopicsRead` of Move to Topic, the notice of the Title Sheet, and the Try again of `host-screen-row-view.tsx`.
- **Chat View and its sheets.** "Loading the conversation", "Loading earlier messages…", "Reading the whole text…" and the Thread Screen's "Loading…" are Waits. The Chat Adapter's reason with "Restarting…" is a Blocker; Send stays off with its reason.

PR 2 moves the failure Alerts and the other failure texts to Events and Notes:

- Events with Try again and ✕ (D9): "Could not paste", "Could not split the Pane", "Could not add a Window", "Could not disconnect", "Could not open Topic", "Could not open Session", "Could not Reopen", "Could not save settings", and the Edge Drawer's "Could not go to Session 1". "Reopen may have happened" is an Event with Open Topic and ✕. The red tmux text of the Terminal is an Event with ✕.
- Notes (D11): "Pane text copied", "Could not copy the Pane text", "Log copied", "Could not copy log".
- Alerts that ask a question stay: Forget, Settle, Kill, Close Window, Delete Host, run lines.

Stays as it is: the In place notices (the Header's "Splitting the Pane…", the Edge Drawer's "Going…", card and row spinners, the Chat View's Pending Message, Status row and Composer upload, field errors, Tailscale's steps), the Approval bar, and the Web View's load failure.

## PRs in landing order

| Id | Title | Blocked by | Review by Gleb before merge |
|---|---|---|---|
| 01 | One Screen Notice for every wait and problem | — | yes |
| 02 | Failure Alerts become Events and Notes | 01 | yes |

Commits of PR 01, in this order, each one green on `pnpm typecheck`, `pnpm test` and `pnpm lint`:

1. This spec, ADR 0060 and the words in `CONTEXT.md`.
2. `src/domain/screen-notice.ts` with its table tests.
3. `modules/content-margins`, NoticeLayer, its D14 test, and the lint (with the old importers in an allow list that the next commits empty).
4. Terminal Screen: the Cover and the Held keys.
5. Host Screen and Go to.
6. Sheets; `HostWriteRow` and `HostReadRow` deleted.
7. Title Sheet, Move to Topic, Chat View and the whole-entry sheet.

Then the e2e suites of the branch through `e2e/sandbox.sh` on the iPhone 17 simulator (the verify skill, step 7).

## Dependency graph

```
01 One Screen Notice ──► 02 Failure Alerts become Events and Notes
```
