# A move across the Bench line goes next to the card

> Supersedes in part:
>
> - [ADR-0044 The phone draws the Bench line](0044-the-phone-draws-the-bench-line.md): "**Move mode keeps Place and Trade.**" Move mode has Place only.

The Mac removes Trade (Muxify ADR 0133). A Sidebar drag that ends on a card across the Bench line now puts the dragged card before or after that card, as a drag on the same side does. The Host Server no longer takes `trade` in `move_card`. Its `before` and `after` already crossed the line, because the Bench line is a position in one list of cards.

We decide the following.

- **Move mode has one rule for every card that is not Pinned.** The cards above the Bench line and the Bench are one list. A target before the picked card is Move above, and a target after it is Move below, on both sides of the line. The Bench row keeps Bench and Unbench.
- **The phone sends `before` or `after` for a drop across the line.** `Drop` is one shape, a side and an anchor. The Host decides the rest: a Board Session that a move takes below the line leaves the Board, as with Bench.
- **A card from deep in the Bench comes up in one tap.** Move above on any card above the line puts it there. No card goes down in exchange, so one more card shows. Bench on the Bench row takes a card down when the user wants that.

## Considered Options

- **Keep Trade on the phone.** Rejected: the Host Server no longer takes it, and the user wants every move to work one way.
- **Replace from Bench on the phone.** Not in scope. The phone did not offer it before, and the Mac keeps it.
