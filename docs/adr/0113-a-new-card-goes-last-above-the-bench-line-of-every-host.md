# A new card goes last above the Bench line of every Host

Decided on 2026-12-28, at the user's request. It is the phone's part of desktop ADR 0152.

> Adds to [ADR 0082](0082-home-shows-one-list-of-the-topics-of-every-host.md): the place of a card that New Topic,
> Unbench or Unpin puts in the one list.

## Problem

Each Host put such a card last above its own Bench line. Home sorts the cards of every Host in one list by their sort
keys, so a new Topic could show in the middle of the list, above the cards of a Host with later keys.

## Decision

- **New Topic, Unbench and Unpin send `after`**: the key of the last card above the Bench line of any shown Host. The
  Host puts the card after it, and takes its own Bench line along when it must.
- **The phone reads the key from the Listings that it holds**, which are the ones that Home draws. A Host that has not
  answered yet counts with its saved Listing.
- **Only a Host that declares `place-after` gets the key.** For an older one, for one shown Host, and for a key longer
  than the Host takes, the phone leaves `after` out. The card then goes last above the line of its own Host.
- **A Try again sends the command of the first send**, with the same `after`, also when the list changed since. It is the
  same Request, and the Host refuses a Request that comes back with other arguments (ADR 0021).

## Alternatives

- **Make the Topic, then send `put_card`.** Rejected: the card would show in one place and then jump, and a break
  between the two would leave it in the wrong one.
- **Read the Listings again before each write.** Rejected: it makes each New Topic wait for every Host, for a list that
  the Host Servers push to the phone in any case.

## Consequences

- The place is right on a Host only after its Muxify is updated.
