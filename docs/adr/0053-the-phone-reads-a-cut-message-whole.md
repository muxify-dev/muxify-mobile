# The phone reads a cut message whole

The Host cuts the text of every Entry it pushes at 4 KiB, whatever its role. The cut keeps the first 200 Entries of a Chat View at about 850 KB, so they come in under 1 s on a 10 Mbit/s link. It was made for tool output, but a Claude Code answer of a few KB is cut too. The user saw the end of an answer only after a tap on "Show all". A chat must show each message whole.

The Conversation Feed now reads each cut user or Agent message whole with `conversation_entries` `whole`, and puts the whole text in its place in the store. It reads the newest ones first, at most 4 at a time. The push and the pages stay cut, so the first batch is as small as before. A read that fails leaves the cut text with "Show all", and the next subscription reads it again.

Two kinds of Entry keep the cut and "Show all":

- **Tool calls and results.** They sit closed in a tool row, and a tool result can be megabytes. The sheet reads one when the user asks for it.
- **A message over 256 KiB.** That is a paste, not an answer. One text view of it would stall the Chat View, and the sheet draws it in pieces.

## Cost

Each cut message costs one more request, and its whole text comes a moment after its cut text. A chat of long messages can send up to 200 such reads when it opens. The phone holds the whole text of each message in memory, up to 256 KiB for each.

## Options considered

- **The Host sends messages whole.** This is one change on the Host, and old phones get it too. But a page of 200 Entries is one frame, and a frame must stay under 16 MiB, so the page needs a byte budget. The first batch would also have no size limit. An old Host still cuts, so the phone needs the read anyway.
- **Show all opens the message in place, not in a sheet.** The user still taps to read an answer.
