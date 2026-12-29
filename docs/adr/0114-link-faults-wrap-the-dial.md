# Link Faults wrap the Dial

Decided on 2026-12-29.

## Problem

Stopping the test Host exercises the SSH library. It cannot lose only the answer to a Say
while the user reads another part of the same Host. Some unit tests made their own
Connection silent. Those tests could not show the same failure on the phone.

## Decision

One catalogue names 21 Link Faults. A Test selects a Host or all Hosts and ends at a
deadline. The wrapper around Dial uses the app's SSH Connection. It opens no second link.
Without a Test it forwards the bytes unchanged. The real SSH suites stay.

The wrapper records the request name by channel and number, even before a Test starts.
It can then hold complete lines of a subscription that is already open. An unrelated
request continues. A lost Say holds the chat pushes for 25 seconds so that the normal
20-second deadline can expire first. At the end of a Test the app receives held lines
in order. A closed channel cannot deliver old data to its replacement.

When two Tests apply, ending the Connection comes first, then holding a reply, dropping
a reply and delaying it. A changed key changes the verdict only. The fingerprint that
the Attach can save is always the one the real Connection returned.

## Limits

A tunnel can close or fail to open. The wrapper cannot read its traffic. A command
that starts a Session outside the Host Server cannot lose an environment reply.
A message typed into a Pane does not use Say. A Host with Sessions only has no
Host Server requests to match.

The native iOS library reports CONNECT for a refused port and AUTH_FAILED for a refused
password. It reports TIMEOUT after 30 seconds when the peer accepts TCP but does not
answer the SSH handshake. A silent live Connection has a separate idle limit of 15 seconds.

## Diagnostics

Every build has Test a problem in Settings. The menu groups the problems by
feature. Stop ends the Tests. Reset all problems also restores the defaults.

Before the first Connection, the app reads `muxify-link-faults.json`. It keeps
the original end time through a restart. It discards expired Tests and rejects
a file saved in the future. Only menu Tests appear in that file and in the
title Hosts · Test. An app message takes priority over the Stop action.

The sandbox sets the user's file aside for the run and restores it afterwards.
A command from the sandbox uses the separate file in ADR 0066.
