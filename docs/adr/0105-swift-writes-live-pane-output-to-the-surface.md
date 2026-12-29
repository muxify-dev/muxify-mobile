# Swift writes live Pane output to the Surface

This changes the return path in [ADR 0103](0103-the-shared-swift-parser-reads-tmux-control-mode.md).
The SSH library still delivers control bytes to the parser through JavaScript.
After parsing, the live screen and output stay in Swift. The phone test in
PR 402 measured the cost of sending those bytes through JavaScript again.

## One screen read answers one caller

Mobile sends a start marker, the Pane state and screen commands, and an end
marker. The markers have their own lines so a failed command cannot cancel
the end marker. The parser consumes the screen replies in order. Only the
Pane state or a failure goes back to the caller. A hook cannot answer the
read.

Swift writes the screen as soon as the last capture answers. Output that
arrives before the end marker can then go on top of that screen. JavaScript
gets an activity notice so it can update the Pane state. A Selection or a
view of Scrollback suspends live output. Those reads still return text or
bytes to the caller.

For a Selection without a Connection (ADR 0014), Mobile reads the local
Ghostty grid after paint, when output settles and when the Connection ends.
The last read waits for Ghostty to process the queued bytes. Copy and the
first repaint on reconnect wait for this read. It sends nothing to tmux
and leaves the Surface in place.

## A Surface can go away while a read is in flight

The read belongs to one Surface and grid. A new read replaces the binding.
The main queue checks that the binding still exists before it writes. A
screen counts as drawn after Ghostty processes its bytes and draws the grid.
On a resize, the old picture can cover the new grid for up to 250 ms. If
the read takes longer, the user sees the reflow until the read finishes.
