# 02 Read-only Chat View in the Surface's place

Status: accepted with one style change (Gleb, 2026-11-29): the docked Composer shows no Pane number and looks like a usual iOS input. In work.
Blocked by: 01, desktop 01 Entry fields in decoders, desktop 02 Extensions record the Transcript path, desktop 03 Conversation Feed capability
Review: **Gleb reviews before merge.** It changes the Terminal Screen's interaction (spec, interaction choices 1 to 5).

Spec: `../spec.md`. Decisions: mobile ADR 0043, 0039, 0041, 0042, 0010; proposal section 8.

## Depends on

- [ ] 01 is merged.
- [ ] A Host CLI built from a desktop commit with desktop 01, 02 and 03, for the live box.
- [ ] Contract problem 4 (a head for "no Agent") has an answer, or 01's fallback is in place. The default view needs to know which Pane has an Agent.

## Step 0: markdown prototype (before any other code in this PR)

The app has no markdown library. Do not pick one blind.

- [ ] Read the Expo v57 docs (https://docs.expo.dev/versions/v57.0.0/) for third-party native libraries, the New Architecture and config plugins. The app runs Expo 57, React Native 0.86, the New Architecture.
- [ ] Build two throwaway prototypes in a separate branch, each drawing the same 200 assistant Entries from the Claude Code fixture (headings, lists, inline code, fenced code, links, a table):
  - A: a native renderer, for example `react-native-enriched-markdown` (Software Mansion; parses with md4c on the native side; needs Fabric; its registry page lists React Native up to 0.84, so 0.86 is unproven).
  - B: a JavaScript parser that draws React Native `Text` and `View`, for example `marked`'s lexer with our own small renderer, or `react-native-marked`.
  If the v57 docs or the Expo directory show a better fit, swap one of these and say why.
- [ ] Compare them on: builds and runs on React Native 0.86 in a Release build; main-thread hang and JS time to mount 200 rows (the perf probe below); text selection and link taps; dark and light Themes; Dynamic Type; size added to the app; how active the project is.
- [ ] Write the result as a short table in this file's `## Comments`, pick one, and record the pick in ADR 0043's Consequences. Delete the prototype branch.

## Files it edits

- [ ] `package.json`, `pnpm-lock.yaml`: the library from step 0.
- [ ] New `src/chat/chat-view-choice.ts`: the per-Pane choice in memory, keyed by Host id and Pane id. A Pane with no choice opens in the Chat View when its feed's `head` shows an Agent, and in the Terminal View when it does not. The choice lives for the process only (ADR 0043).
- [ ] New `src/hooks/use-conversation.ts`: runs `followConversation` from 01 for the active Pane while the Terminal Screen has focus and the Chat View shows it. It gives the store's state to the screen.
- [ ] New `src/components/chat-view.tsx`: the view in `surfaceArea`. The Screen Frame first (ADR 0041): the Header is already there, and the content area shows a progress line until the first `head`. An inverted `FlatList`, so the newest row is at the bottom. Its first render mounts one screenful (`SCREENFUL` from `src/hooks/use-row-budget.ts`) and each later batch `ROWS_PER_FRAME`. It follows the bottom while the user is at the bottom. Scrolled up, a "↓ N new" pill in the place and look of the Scrollback's Jump to latest (`ScrollBackIndicator` in `src/app/terminal.tsx`). The scroll place is kept per Pane in memory. A horizontal drag is the Pane Swipe, through `src/hooks/use-pane-swipe.ts` with the same thresholds. On iPad the rows sit in a centred reading column, and the Edge Drawer works as today.
- [ ] New `src/components/chat-rows.tsx`: user text as a bubble; assistant text as markdown (`src/components/chat-markdown.tsx`); one row per tool call with its result, closed by default, with the tool name, a one-line summary of the input, and the result size; a tap opens the row. A marker as a thin line ("context compacted", "resumed", "aborted", "API error"). An "Image" chip per placeholder. A sub-agent call as a thread row (it opens nothing until 03). The Status row last (interaction choice 5).
- [ ] New `src/components/chat-markdown.tsx`: the wrapper around the library, with the Theme's colours.
- [ ] `src/app/terminal.tsx`: in `surfaceArea`, draw `ChatView` over the `TrackpadScroll` with the `PaneSurfaceView`s when the active Pane shows its Chat View. The Surfaces, the ruler and the attach stay mounted under it, hidden from touch and from VoiceOver, so the switch back is at once and the grid sizes do not change. The `MouseLayer`, `ScrollRail`, `ScrollBackIndicator` and `LayoutMap` hide while the Chat View shows. `EdgeGrip` stays. The Cover draws over the Chat View as it does over the Surfaces. The Chat View holds input as a sheet does (ADR 0039): the keyboard goes down and the Key Row hides (interaction choice 2). The `options` table gets a toggle `chat-view` "Chat View" next to Zoom Pane, only when the active Pane has an Agent. `gripActions` gets `'chat-view': optionRun(options, 'chat-view')`. `shortcutHandlers` gets `'switch-view'`.
- [ ] `src/components/terminal-header.tsx`: a `Stack.Toolbar.Button` left of the Options menu in the same `Stack.Toolbar placement="right"`, as `src/app/web-view.tsx` puts Reload and Close Page. Icon `apple.terminal` (`>_`) with the label "Terminal View" while the Chat View shows; `bubble.left` with the label "Chat View" while the Terminal View shows. Only when the active Pane has an Agent. New props: `view` and `onSwitchView`.
- [ ] `src/lib/grip-actions.ts`: a catalog entry `'chat-view': { title: 'Chat View', symbol: 'bubble.left' }`. The Terminal Screen gives the title "Terminal View" through `GripActionTitles` while the Chat View shows. The Web View leaves it dimmed. Settings > Grip Actions lists it from the catalog with no change there.
- [ ] `src/keyboard/keyboard-shortcuts.ts`: a `switch-view` action, title "Switch Chat View and Terminal View", default chord ⇧⌘C (interaction choice 4). Settings > Keyboard Shortcuts lists it from `KEYBOARD_ACTIONS`.
- [ ] `src/tmux/attach.ts`: `visitShownPanes` reads only the active Pane while the Chat View shows it (interaction choice 1). It needs the screen to tell the Attach which view shows. A Pane shown in the Chat View is a visit, so `mark_read {panes}` goes out as today.
- [ ] New `e2e/chat-view.sh` and new `e2e/lib/transcript.sh`.
- [ ] `CONTEXT.md`: Chat View, Terminal View, the Header icon in Header and Options, the Grip action, the Keyboard Shortcut, Unread on visit in the Chat View. Merge the glossary fragment's terms (Agent, Status, Transcript, Entry, Chat View, Terminal View, Conversation Feed) into `CONTEXT.md`.
- [ ] `docs/adr/0043-*.md`: Consequences for the library pick and for interaction choices 1 to 5.
- [ ] Unit tests next to each file.

## The docked Composer (Gleb's review: "changes needed")

Gleb: "i should just have an input and chat in the chat mode all the way". The Composer is docked at the bottom of the Chat View (ADR 0044). It changes interaction choice 2.

- [x] `src/composer/composer-panel.tsx`: a `docked` mode (a lower text field, no keyboard when it mounts, the keyboard back after a Send) and a `sendOff` reason that turns Send off and shows the reason. The same component and the same Draft store as the Composer of the Terminal View.
- [x] `src/app/terminal.tsx`: the Composer shows while the Chat View shows, in its place between the content area and the Key Row, so the keyboard clearance keeps it and the chat's last row above the keyboard. Compose and the Keyboard item act on the docked Composer. Its Send goes through the Outbox, as every Composer Send does.
- [x] New `src/chat/send-off.ts`: `sendOffReason`, the one rule for "Answer the Approval first": an open Approval in the feed, or the `head` Status `blocked`. Issues 04 and 05 extend it there.
- [x] `src/domain/keyboard.ts`: a `composer` target. In the Chat View a hardware keyboard types into the docked Composer; the software keyboard comes only from a tap on it.
- [x] `docs/adr/0044-the-chat-view-docks-the-composer.md`, `CONTEXT.md` (Composer, Keyboard Intent, Chat View), the spec.

### Verification

- [x] Unit: `keyboardTarget` gives the docked Composer the hardware keyboard and nothing else (`src/domain/keyboard.test.ts`). `sendOffReason` is off for `blocked` and for an open Approval (`src/chat/send-off.test.ts`). The docked panel shows "Answer the Approval first" with Send off and the Draft kept, shares the Draft with the Terminal View's Composer, takes no keyboard on mount, and takes it back after a Send (`src/composer/composer-panel.test.tsx`).
- [x] Live, `e2e/chat-view.sh` step 7: the docked Composer sends "SUITE-TYPED one", and Pane A's tty gets exactly that text and one Enter; the Draft empties, and the user bubble shows when the Transcript has the text. A Draft typed in the Chat View is in the Terminal View's Composer, and back. With `@muxify_agent_status blocked`, "Answer the Approval first" shows, Send is off, a tap sends nothing and the Draft stays; with `working` again it sends. With the keyboard up, the Composer and the Status row are above the keyboard.
- [x] Live: a hardware key in the Chat View types into the docked Composer, with no tap first (`e2e/chat-view-keys.sh`, XCUITest `typeKey`). Run on the iPhone 17 simulator; the iPad simulator is missing. The first key only tells iOS that a hardware keyboard is there, and is lost, as in any app.

## The one change it builds

A Pane where an Agent runs opens in a read-only Chat View in the Surface's place, and the user can switch it to the Terminal View and back in four ways.

## Result you see

Open a Topic whose active Pane runs Claude Code. The chat shows at once: your messages as bubbles, Claude's text as formatted markdown, each tool call as one closed row, and "working · 1 min" at the bottom. New Entries come in at the bottom. Scroll up, and "↓ 3 new" shows when more come. Tap `>_` in the Header: the terminal is there at once, with the dialog or prompt as always. Tap the speech bubble: the chat is back at the same place. Swipe sideways: the next Pane shows, in its own view. A Pane with a shell has no Header icon.

## Verification

### Unit

- [ ] `chat-view-choice`: a Pane with an Agent and no choice is Chat View; a Pane without an Agent is Terminal View; a choice per Pane stays, and does not leak to another Pane or Host.
- [ ] Rows from the store: a tool call and its result (linked by `call`) are one row; a marker sits before the Entry it names; a thread Entry is a thread row; an unknown kind gives no row.
- [ ] The Options table has the toggle only when the active Pane has an Agent, and `optionRun(options, 'chat-view')` flips it. The Grip action is dimmed without an Agent.
- [ ] `rebind` refuses ⇧⌘C for another action while `switch-view` has it.
- [ ] `TerminalHeader` renders the icon left of Options with the right label for each view, and no icon without an Agent (`src/components/terminal-header.test.tsx`).
- [ ] Unread on visit: with the Chat View on the active Pane of an unzoomed Window of two Panes, `markPanesRead` gets only the active Pane (`src/tmux/attach.test.ts`).
- [ ] Log: the sentinel string in the fixture text appears in no Log line of the screen, the hook or the rows.
- [ ] `pnpm test`, `pnpm lint` and `pnpm exec tsc --noEmit` pass.

### Live

- [ ] Suite: `MUXIFY_E2E_MUXIFY=<desktop build> bash e2e/chat-view.sh` (it runs itself through `e2e/sandbox.sh`). Host CLI: desktop 01, 02 and 03. Simulator: `ios-sim run iphone`.
- [ ] Seed: `e2e/lib/transcript.sh` makes Topic Ship with one Session whose Window 0 has two Panes: Pane A runs the fake `claude` with the Claude Code fixture Transcript; Pane B runs the shell.
- [ ] Scenario and pass predicate:
  - [ ] Open Ship. Pass when the content area shows the Chat View (`id="chat-view"`), the last fixture assistant text is on screen, and the Header has `label="Terminal View"`.
  - [ ] The suite appends one user and one assistant line. Pass when both rows show within 3 s, and the view is still at the bottom.
  - [ ] Scroll up by two screens, append three lines. Pass when `label="3 new"` shows; a tap on it brings the last row on screen.
  - [ ] Tap `label="Terminal View"`. Pass when the Surface shows the Pane's text within one snapshot (no Connection Screen), and the Header has `label="Chat View"`. Tap it again: the chat is at the same scroll place.
  - [ ] The Grip action (slide to its slot), the Options toggle and ⇧⌘C (on the iPad simulator, with the XCUITest `typeKey` of `e2e/command-keys.sh`) each switch the view.
  - [ ] Pane Swipe left: Pane B shows its Terminal View and the Header has no view icon. Swipe right: Pane A shows its Chat View.
  - [ ] Unread on visit: with Pane A done and Unread on the Mac, opening Ship makes it read, as `e2e/unread-on-visit.sh` checks with `muxify environment show --json`.
  - [ ] With a plain `cli-latest` Host CLI (no `conversation`): Pane A opens in the Terminal View and has no icon.
- [ ] Run `e2e/pane-swipes.sh`, `e2e/edge-drawer.sh`, `e2e/header.sh` and `e2e/unread-on-visit.sh` again. All pass.

### Perf

- [ ] Metric: the longest main-thread hang, and the main-thread time, from the tap that opens Ship to the first row on screen, with 200 Entries in the first batch. Second metric: the hang of the switch from the Chat View to the Terminal View and back.
- [ ] Probe: the xctrace Hangs and Time Profiler run in the spec, during the first two steps of `e2e/chat-view.sh`, on a Release build.
- [ ] Baseline on `master` first: the same suite steps open Ship with Pane A in the Terminal View (there is no Chat View). Record the longest hang and the main-thread time.
- [ ] Fails when: any hang is over 250 ms (ADR 0041's bar), or the main-thread time from tap to first row is more than the `master` baseline plus 150 ms, or the switch to the Terminal View has a hang over 100 ms. The same numbers decide step 0's pick.

## Comments

### Step 0: markdown library (prototype result)

Release build, iPhone 17 simulator, React Native 0.86.3, New Architecture. 200 rows in an inverted FlatList through `useRowBudget`. Worst of 3 clean runs. The Claude fixture has no markdown, so the rows are generated (headings, lists, fenced and inline code, links, tables).

| Criterion | A: react-native-enriched-markdown 1.2.0 | B: marked 18.3.0 + own renderer |
|---|---|---|
| Builds and runs (RN 0.86, New Arch, Release) | yes | yes |
| Hangs instrument rows, budget path / drain | 0 / 0 | 0 / 0 |
| Longest main-thread busy streak, budget / drain | 201 / 153 ms | 94 / 78 ms |
| Main-thread busy in 20 s, budget / drain | 626 / 888 ms | 281 / 656 ms |
| JS-thread busy, budget / drain | 314 / 243 ms | 114 / 621 ms |
| Wall time to first 16 rows | 267 to 314 ms | 161 to 171 ms |
| All 200 rows in one render (stress, not an app path) | hangs 773, 885 ms | hang 889 ms |
| Native size added | +2.72 MB (highlight, math, video off) | 0 |
| JS bytecode added | +67 KB | up to 145 KB |
| Selection, link taps | not driven | not driven (selection stays in one block) |
| Dark and light, Dynamic Type | table contrast low in dark; inline code did not scale | fine, all scaled |
| Project | active (Software Mansion), lists RN 0.83 to 0.88 | very widely used |

Pick: **B**. It has the lower main-thread cost and no native code. The row budget is needed with either (the one-render stress fails the 250 ms bar for both). Unproven: link taps and selection on a device, real assistant markdown, a 100 KB message.

