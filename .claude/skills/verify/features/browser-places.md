# Browser Tabs and Places

The Title Sheet lists the Browser Tabs that desktop Muxify stores for a Window. A tap opens the Tab in the Web View. A Live Page keeps its state, a half filled form included, when the user leaves and comes back. A Topic or a Session with no Topic opens again where the user left it: its Topic Place or Session Place.

Suites: `browser-tabs` `live-pages` `topic-place` `session-place` `open-links` `phone-tabs` `host-only-link`
Guards: `src/browser/*` `src/app/web-view.tsx` `src/topics/visit.ts` `src/topics/open-topic.ts` `src/hooks/use-route-session.ts`

## Sub-features

- `browser-tabs` lists the Tabs that the phone can reach and opens one in the Web View (`browser-tabs`).
- `live-pages` keeps a page as the user left it, per Topic (`live-pages`).
- `open-links` opens a link tapped in a Pane as a Phone Tab of its Window (`open-links`).
- `phone-tabs` lists the pages open on the phone first, a URL that is also a Mac Tab once, and keeps a Phone Tab after an app restart (`phone-tabs`).
- `host-only-link` loads a link at a Host-only address from the Host, through the app's proxy and an SSH channel (`host-only-link`).
- `topic-place` opens a Topic again at its Window, Pane and Tab (`topic-place`).
- `session-place` opens a Session with no Topic again where it was (`session-place`).

## How to get to it (user POV)

- On the Terminal Screen, press the title, then a Tab under `Browser tabs`.
- Leave a Topic, then open it again from the Host Screen.

## Driving it with the e2e harness

Preconditions:

- The baseline in `README.md` holds.
- A suite stores Tabs with the sandbox's `stored-tabs <window> <active tab's index> <url>...`.

- **Run the Browser Tabs suite.** Run `ios-sim run iphone -- bash e2e/run.sh browser-tabs`. It takes about 80 s (measured, 2 runs).
- **Open a Tab.** `agent-device press 'label="Tab http://localhost:3000/"'`. `wait 'id="web-view-title"'`.
- **Prove the Place.** Go back, open the Topic again, and assert the Window and the Tab in the tree.

## Gotchas

- The sandbox's `muxify browser` is a stub that fails and writes each call to `$MUXIFY_E2E_ROOT/browser-calls`. A suite reads that file.
- A Tab on an address the phone cannot reach shows `Try again`, by design.
