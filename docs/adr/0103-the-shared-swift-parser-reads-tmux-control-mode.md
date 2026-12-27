# The shared Swift parser reads tmux control mode

This replaces the choice of TypeScript for the parser in
[ADR 0006](0006-tmux-control-mode-in-typescript.md). The Control Connection
still drives tmux with control mode. Commands, SSH and the Attach stay in
TypeScript. The app still sends output through JavaScript to the Surface.

## Each Control Connection owns a parser

In the recorded Session, reply 352 accepts the attach. Reply 357 answers the
first command. A parser that delivers only command replies leaves Mobile
waiting for 352. A parser that counts every block as a command reply can give
a command the answer to a hook.

Each Connection gets an Expo shared object. It owns a Swift parser and keeps
a partial line or block between reads. The parser returns every block with
its owner, both layouts of a Window and its flags. Each read is synchronous.
The caller receives the events in order. Expo carries output and reply lines
as byte arrays so a read can end in the middle of a character.

## Desktop owns the parser

Two implementations can disagree on which reply closes a block. The Desktop
repository owns MuxifyPanes. Mobile keeps a copy in
`modules/pane-core/ios/core`. The adjacent `core.commit` names the Desktop
commit. Change the package there, then run `scripts/sync-pane-core.sh` here.
The check compares the copy with that commit. An update to Desktop alone
cannot change the Mobile build.

Jest uses Node to load the same Swift parser and event conversion. Its test
adapter needs Swift and the headers from Node. The simulator tests cover the
Expo module and the Surface.
