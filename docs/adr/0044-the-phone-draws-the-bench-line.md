# The phone draws the Bench line

The Mac replaced In Play, the Guests and the Open Places with one movable Bench line (Muxify ADR 0106, ADR 0107). The Host sends the new form to a client that declares the capability `bench-line`: `unpinned: {kind: "bench_line", above, below}`, with no `open_place` card. A client that does not declare it gets the old `in_play` form as a mapping, which the Host drops in protocol 3. The phone moves to the new form, so the mapping can go.

We decide the following.

- **The phone declares and requires `bench-line`.** It is next to `board` in the required capabilities. A Host CLI without it falls to Sessions only, and the phone updates it (ADR 0016), as it does for `board`.
- **The phone reads one form.** `parseUnpinned` reads `bench_line`. The `in_play` form is a Host CLI that is too old, as the flat `list` is: the phone offers the update and keeps no code for the old shape.
- **The Board tab is the Pinned cards, the cards above the Bench line, the Bench row and the cards below.** The Bench row is the Bench line: it stands between the two lists and opens the cards below it, with the Bench peek of ADR 0024 as before. There is no Guests section, no In Play title and no Open Place row.
- **A card above the line is a Topic or a Board Session, and a card below it is a Topic.** The long-press menu offers Bench on a card above the line, and Unbench on a Benched Topic. Unbench is the new name of Make a Guest and sends `unbench_topic`. Move Up and Move Down send `move_card`, and the Host decides at the line, since the line counts as a neighbour.
- **Move mode keeps Place and Trade.** A card goes before or after a card of its own side. Across the line it is a Trade with a card of the other side. Fill goes with the Open Place.
- **The phone does not move the line.** Raise, Lower, the drag of the line and Choose Unbenched… stay on the Mac. A move of the line on the Mac moves it on the phone, because the Host keeps one line for each Environment. The phone keeps no card rule of its own, so a Board Session that a move sends below the line leaves the Board, and the phone shows what the Host pushes.

## Considered Options

- **Keep reading `in_play` beside `bench_line`.** Rejected: a second code path for a Host that the phone updates by itself.
- **Raise and Lower in the phone's menu.** Rejected for now: the plan names none, and the line is a rare move. The Host Server already takes `move_bench_line`, so it can be added without a new capability.
- **Choose Unbenched… on the phone.** Rejected, as Choose In Play was: a check step and an order step need the palette's view, which the phone does not have.
