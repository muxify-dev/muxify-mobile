# An open Topic shows one list of Topic Windows on a Host that declares `topic-windows`

The Mac now shows an open Topic as one list of Topic Windows, with a Folder label on each row and a New Window in… Action (Muxify ADR 0128). The Host Server tells a client about it with the capability `topic-windows`. The phone still showed a header for each Session in the Title Sheet and the Edge Drawer, and its New Window opened a Window in the attached Session only. The phone and the Mac showed one Topic in two ways.

We decide the following.

- **The phone declares `topic-windows`, and it is not required.** A Host that did not declare it keeps today's Title Sheet, Edge Drawer, header and New Window, with no change. `HostServerState` says which: `topicWindows: true` when the Host's hello has it, as `goTo` does.
- **One flat list.** The Title Sheet's Windows list and the Edge Drawer list the Topic's live Sessions in the order the Host gives them, and in each Session the Windows by tmux index. No Session row or header stays. Each row names its Session, so a pick in another Session does the switch the phone does today. The phone keeps no Window order of its own.
- **The Folder label is the Session's base name.** It is the name before `/<topic-slug>`. A second Session with the same name stem shows as `gs 2`, for `gs+2`: the number is how many Sessions with that stem came before it, as on the Mac. A row shows the label, and the Header shows it in place of the Session name, only when the Topic has 2 or more live Sessions. A Topic with one Session shows no label, because it would name the only folder.
- **New Window in… reuses the Add a Session sheet.** It is the same screen with a `newWindow` parameter: the same folder read, search and rows. Its groups are In this Topic (each folder once, with its Windows), Worktrees, Session Paths and the home folder `~`. A tap on a row sends `new_window` with `directory` and the Topic as target. The Host finds the Topic's Session for that folder or adds one. The Request id stays the same on a second try, so the Host opens one Window. A long press on a row with a checkout offers New Worktree…, which sends the `add_session` that Add a Session sends, with `new_worktree`.
- **New Window stays.** It is a raw tmux `new-window` in the attached Session. New Window in… is a second entry next to it, in Options and as a Grip action, and only on a Host that declared `topic-windows` while the Attach holds a Topic.
- **The Host Screen, the Board and the Chat View do not change.**

## Considered Options

- **Show Session headers when Sessions are more than one, and labels in them.** Rejected: it is the Mac's rejected "keep the headings" option, and a Window key or a pick would still land under a heading the user did not choose.
- **A new sheet for New Window in….** Rejected: the rows, the search and the folder read are Add a Session's, and a second sheet would copy them and drift.
- **Change New Window to ask for a folder.** Rejected: a raw tmux `new-window` in the attached Session needs no Host Server and works in Sessions only. It stays for a Host that cannot do more.
