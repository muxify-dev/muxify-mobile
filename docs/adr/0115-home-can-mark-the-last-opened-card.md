# Home can mark the last opened card

Decided on 2026-12-19, in Gleb's answers D1 to D7 on the plan for the Last Opened.

> Changes in part [ADR 0074](0074-the-host-screen-does-not-show-where-the-attach-is.md): Home can mark one card. It still shows no phase of the Attach.

## Problem

ADR 0074 took the phase of the Attach off Home, because the user comes to Home with Back and knows where the phone is. That is not so after some time away. With many cards on several Hosts, the user looks for the card where they stopped.

## Decision

- **The phone keeps one Last Opened**: the Host, the Topic or the Session that owns the Place, the Session, and the time. There is one for the whole phone. The Attach writes it at each arrival, next to the Last Place, whichever way the user came. A Disconnect and a restart keep it. Deleting its Host deletes it.
- **Mark Last Opened** in Settings shows it. It is off by default and belongs to this phone. The Attach writes the record also while the switch is off, so the mark is right as soon as the user turns it on.
- **The mark is a light accent tint on the whole card**, with no new glyph and no change of height. It moves no row, so it does not wait for the Touch hold (ADR 0083). VoiceOver says "Last opened" after the label.
- **One row has the mark** (`src/domain/last-opened.ts`). In the Board view it is the card of the Topic or of the Board Session, else the row of the Session in No Topic. A closed Bench row or No Topic row has the mark while the card is behind it. In the Sessions view it is the row of the Session.
- **A card that its Host lists no more leaves no mark.** The record stays until the next arrival.

## Alternatives

- **Show the phase of the Attach again.** Rejected for the reason of ADR 0074. Where the user stopped is a different question, and it has an answer also with no Attach.
- **Use the Last Place.** Rejected: a Disconnect clears it, because it means "do not take me back". The user can still want to see where they stopped.

## Consequences

- The tint is the system accent at low opacity over the row's surface, because the chrome takes only system colours (ADR 0091).
- A Session opened from the Sessions view is opened with no Topic, so the Board view does not mark the Topic that the Session is in.
- A Session renamed on the Mac while the phone is on it moves the record with it. One renamed later has no mark until the next arrival.
