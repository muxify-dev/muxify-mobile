# Every change to the Host waits in one Outbox

Decided on 2026-12-21, as decisions D9, D10 and D11 of the bad-connection brief, and rules R3 and R4. It joins
[ADR 0021](0021-a-request-id-goes-with-each-host-cli-write.md), [ADR 0022](0022-every-pane-input-goes-through-the-outbox.md)
(the Outbox) and [ADR 0023](0023-split-and-new-window-happen-one-time.md) into one model. It changes no behaviour: the
three kinds of change keep the rules that each ADR gave them, and what is new is where the rules live.

## Problem

Three modules each kept a change until the Host confirmed it, and each had its own shape: the Outbox for keys
(`input-outbox.ts`, `input-lane.ts`), the Verb guard for split and New Window (`verb-guard.ts`), and the resend inside
the Host door for a Host Write (`sendWithResend`). Each had its own epoch, its own link, its own close. A new change,
such as a Say, had to pick one by copying it, and a screen could still call the Host door's `write` and skip the
resend.

## Decision

- **A Change is a keys, a verb or a write.** `src/outbox/entry.ts` has the one model: `Change`, `EntryId`,
  `EntryState`, and `LaneRule`. A read only asks, so it has no kind and never enters the Outbox (R4). Say comes in a
  later change, as a fourth kind.
- **One pure `LaneRule` for each kind.** It has `afterBreak`, `step` and `view`. The key Lane (`key-lane.ts`) and the
  verb Lane (`verb-lane.ts`) are the rules of ADR 0022 and ADR 0023 as they were, and both ask first after a break:
  they read the Pane's mark or the Session's Op before they send. The write Lane (`write-lane.ts`) is the rule of ADR
  0021: send again one time with the same Request id, and then the write is in doubt. A new change picks its kind and
  takes that kind's rule, or adds a rule with its idempotency key and its cases in `outbox.test.ts` (R3).
- **One runtime.** `outbox.ts` runs the effects of every rule, drops the answer of a Connection that ended (its
  epoch), and tells each Entry's listeners. A Lane has one Target, so a slow entry on one Target does not delay an
  Entry on another (R4).
- **One Outbox for each Host, and the Lanes of an Attach close with the Attach.** `outboxOf(host)` lives as long as
  the app. It holds the write Lane. `outbox.attach(options)` makes the key Lanes and the verb Lane of one Attach, which
  share the Attach's Connection and close with it, as before. A Host Write goes into the Outbox as `send(change)`.
- **Only the Outbox calls `door.write`.** The Host door's `write` is one send and throws `WriteChannelEnded` when the
  channel ends before the `end`. A lint rule fails `door.write` outside `src/outbox/` with "Put a Change into the
  Outbox", and no `eslint-disable` of it passes review (D12): a change that needs one changes the Outbox and this ADR.

## Considered Options

- **One state machine for all kinds.** Rejected: the three rules differ in what a break means. A key reads the Pane's
  mark, a verb reads the Session's Op, and a write only asks again. One machine would be the union of three.
- **One Outbox for each Attach.** Rejected: a write has no Attach, and it must outlive the screen that started it.
- **Serialise the writes of one Target in this change.** Rejected here: it would change what the app does, and this
  change is structural. Writes stay concurrent, each with its own Request id. The Lane order of writes can come with a
  change that needs it.

## Changed on 2026-12-21: the Deadlines (D3, R2)

Every Host Call now has a Deadline, and ends as a `HostCallEnd`: answered, failed, or in doubt.

- **A read** is 10 s, the connect included. Past it the read fails and its request is cancelled on the Host. A read's
  end has no in-doubt case, which is its type (`ReadEnd`).
- **A write** is 20 s. The Host door's `write` ends in doubt past it, with `late`: the end of the same send. The write
  Lane takes the in-doubt end as its own end (`deadline`), and a late answer moves the Entry to confirmed, a late
  refusal to refused, and a late channel end changes nothing. A write whose Connection did not open by then fails and is
  never sent.
- **A tmux verb** is 20 s, and the verb Lane owns it (`deadline` event, `DEADLINE_MS.verb`). Past it the verb is in
  doubt: the tap's promise ends as for a break, the Entry shows in doubt, the Lane holds its one unconfirmed verb, and a
  late answer of tmux still ends it.
- The conversation feed and the ping keep their own timing (N1).

## Changed on 2026-12-22: the say Lane (D4, D5, N4)

A Say is the fifth kind of Change in the Host's Outbox, `say`. It leaves the Connection's Host Server link.

- **The wire.** `{ say: { conversation, text, request } }`. The Host door's `say` sends `request` only when the Host
  Server declared `say-request` back (the phone declares it), which the live state carries as `sayRequest`. A Host
  Server with no `say-request` gets the plain Say as today: no Request id, so no resend. A channel that ends after the
  send left is then in doubt, and the Lane holds the message, because the Host may have it.
- **The rule.** The say Lane takes the write Lane's rule (`writeRule`): send again one time with the same Request id,
  then in doubt, and a late answer applies. A Say adds one phase, queued: a Say waits until the Say before it in the
  same conversation has ended, in whatever way, so a Say sent after one in doubt is not sent before it. Other
  conversations and Host Writes do not wait for it.
- **The Request id.** The Composer makes one `newRequestId()` at Send and keeps it in the message, for every send of
  it, also the user's Send from a held bubble. The Host Server's ledger keeps the answer for 24 hours (desktop ADR
  0145, the same ledger as the Host CLI writes), which settles N4: a repeat inside a day gives the first answer, and a
  failure is not stored, so a repeat after a refusal tries again.
- **Only the Outbox sends.** `door.say` joins `door.write` in the lint rule of this ADR (R3).
- **No Deadline gap.** A Say has the 20 s Deadline of a write.
