# 01 Conversation Feed client and Entry store

Status: ready
Blocked by: desktop 03 Conversation Feed capability (its fixture folder; work can start before it)
Review: no Gleb review needed before merge. Nothing on screen changes.

Spec: `../spec.md`. Contract points used: the Capability, Entry, Subscription and the `head` reset. Contract problems 1, 2, 3, 4, 5 and 10 touch this PR.

## Depends on

- [ ] desktop 03 Conversation Feed capability has pinned the wire form in MuxifyCore's `Tests/MuxifyCoreTests/Fixtures/Protocol/<NN>-conversation/frames.jsonl`. Until then, build against hand-made frames in the same folder name that follow the contract. Before merge, replace them with a copy of the desktop folder, byte for byte.
- [ ] Contract problems 2, 3, 4 and 5 have an answer from the desktop side. If one stays open at merge time, this PR does the fallback that the step below names, and says so in its PR body.

## Files it edits

- [ ] `src/ssh/host-server.ts`: add `'conversation'` to `PHONE_CAPABILITIES` (not to `REQUIRED_CAPABILITIES`), and `conversation?: true` to the `live` state, as `goTo` does. The phone must declare it, because a server sends a capability's items only to a peer that declared it (desktop ADR 0086).
- [ ] New `src/chat/conversation.ts`: the types and the parser at the boundary. `Entry {index, at, role, tool, text, call, thread, images, clipped, turn}`, `Marker {before, kind}`, `Head {id, kind, count, status, …}`, `Approval {…}` (parsed now, drawn in 04). It parses once and throws with the path of the first wrong field, as `src/topics/topic-detail.ts` does. An unknown `role` or marker `kind` gives no row and never throws, because a newer Host may send one. Thinking never arrives, so it has no type.
- [ ] New `src/chat/conversation-store.ts`: a pure reducer with no React. State: the conversation id, the Agent kind, the Status, the count, the Entries by index (sorted, each index once), the markers, and the open Approvals by id. Steps: `head` (a new id empties everything), `entry` (a second copy of an index replaces the first, because items push state), `marker`, `approval`, `approval_closed`. It answers `after()`: the highest index it holds, or null.
- [ ] New `src/ssh/conversation-feed.ts`: `followConversation(server, {pane}, onState, say)`, shaped like `followTopic` in `src/ssh/topic-feed.ts`. It subscribes with `after` from the store. It subscribes again with the store's cursor when the server comes back live on the same Connection, and when the Host ends the subscription while the server stays live (ADR 0031). It stops at once on its stop call and cancels the call. It ends its subscription when the app goes to the background, and subscribes again with `after` on the return, after the `ping` of ADR 0031 has kept the Connection. Without `conversation` in the server's `hello`, it reports "no feed" and sends nothing.
- [ ] `src/ssh/host-connections.ts`: only to give the feed the foreground and background phase that `lifecycleChanged` already has. No other change.
- [ ] `src/test-support/fake-host-server.ts`: a subscription that stays open and pushes a list of items that the test gives, one by one, with a call to push more and a call to end it. Today the fake pushes one item only.
- [ ] `src/test-support/protocol-frames.ts`: accept the new fixture name.
- [ ] New `src/ssh/__fixtures__/host-server/<NN>-conversation/frames.jsonl`: the copy of the desktop folder.
- [ ] New `e2e/conversation-feed.test.ts` and one `package.json` script `e2e:conversation-feed`.
- [ ] Unit tests next to each new file.

## The one change it builds

The phone can follow one Agent conversation from the Host Server and hold its Entries in memory, with no screen that uses it yet.

Fallbacks if a contract problem is still open at merge:

- Problem 2 (no list of open Approvals in `head`): the store keeps the Approvals it has after a new subscription, and 04 must take this up before it merges.
- Problem 3 (no `watch` flag): the feed subscribes only while a Chat View shows the Pane (02 decides when). 05 cannot build the Terminal View bar for another app's Approval without it, and says so.
- Problem 4 (no head for "no Agent"): the feed treats the end of the subscription with an error as "no Agent here".
- Problem 5 (no `conversation` on resubscribe): after a return from the background, the feed subscribes with `after: null` and starts the store again from the first `head`. This costs the last N Entries once, and it is never wrong.

## Result you see

Nothing on screen changes. The Log of a Host whose Host Server has `conversation` shows the capability in the line that names the build. A Host Server without it changes nothing.

## Verification

### Unit

- [ ] Each frame of the copied fixture parses. The test reads the frames with `protocolFrames` and plays the `item`s of the conversation subscription through the feed and the store with the fake Host Server.
- [ ] Resume: a store with Entries up to 811 subscribes with `after: 811`. Items 812 to 841 arrive, and the store holds 0 to 841 with no gap and no copy.
- [ ] Reset: a `head` with a new `id` empties the Entries, markers and Approvals before the next Entry lands.
- [ ] Copy: the same `entry 812` twice leaves one Entry 812, the later one.
- [ ] A clipped Entry keeps `clipped` (the full byte length).
- [ ] An unknown role and an unknown marker kind give no Entry and no throw. A wrong type in a known field throws with its path.
- [ ] The server stops and starts again on the same Connection: the feed subscribes again with the cursor, once.
- [ ] Background and return: the feed cancels its call on background and subscribes with `after` after the return.
- [ ] A server whose `hello` has no `conversation`: no subscribe goes out.
- [ ] `PHONE_CAPABILITIES` has `conversation`, and a server without it is still `live` (it is not required).
- [ ] Log: the fixture's Entry text holds the sentinel `SENTINEL-ENTRY-TEXT`. No line that the feed or the store says holds it.
- [ ] `pnpm test`, `pnpm lint` and `pnpm exec tsc --noEmit` pass.

### Live

- [ ] Suite: `MUXIFY_HOST_CLI=<desktop build> pnpm e2e:conversation-feed`. It makes its own run folder, `TMUX_TMPDIR` and Muxify config, as `e2e/host-server.test.ts` does, with `TMUX` and `TMUX_PANE` removed, and checks the socket path is inside the folder before it stops the server. Host CLI: a desktop build with desktop 01, 02 and 03.
- [ ] Scenario: one tmux Pane runs `sleep` linked as `claude`. The suite copies `claude-2.1.296.jsonl` from the desktop fixtures into the run folder, and sets `@muxify_agent claude`, `@muxify_agent_conversation <its session id>` and `@muxify_agent_transcript <path>` on the Pane. The phone's own `createHostServer` and `followConversation` subscribe with `after: null`.
- [ ] Pass when: (a) the first `head` has the fixture's id and `count` equal to the number of Entries that `muxify agent conversation` prints for the Pane; (b) the store holds the last N Entries with no gap; (c) after the suite appends two lines (one user message, one assistant message), the store holds two more Entries within 2 s; (d) after the suite changes `@muxify_agent_conversation` to a second copied Transcript, the store holds only the second conversation's Entries; (e) a cancel and a new subscribe with the cursor gets only the Entries after it.
- [ ] The same suite with the plain `muxify` from `cli-latest` (no `conversation`): the feed reports "no feed", and no subscribe goes out.

### Perf

- [ ] Metric: bytes that cross the channel for the first open, and the JS time to parse and apply them. Probe: the live suite counts the bytes of each `item` frame on the channel, and times `parse + apply` of the first batch with `performance.now()` under Node. A second Transcript of about 11 MB is made in the run folder by repeating the fixture's lines with new indexes.
- [ ] Baseline on `master`: no feed exists, so there is no baseline for bytes. Record the time of the Topic subscription's first item on the same run, for scale.
- [ ] Fails when: on a link limited to 10 Mbit/s (an average mobile link; the suite paces the channel's Host output), the time from the subscribe to the whole first batch in the store is more than 1 s, or the first open sends more Entries than the server's N, or the apply of the first batch takes more than 50 ms under Node. The suite also prints the time at 1 Mbit/s (a weak link), with no limit. A number over this goes back to the desktop side (problem: clip size or N). The bytes are logged, not limited: the server's N and clip cap them at about 850 KB.

## Comments
