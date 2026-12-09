# The phone draws the Host's list of sub-agents

This decision replaces the "One pure function says what runs" and "A Host
that sends no `task_id` never ends a background launch" points of
[ADR 0050](0050-the-chat-view-draws-harness-entries-folds-tool-runs-and-selects-text-in-a-sheet.md),
and its `thread_activity` item. The desktop's ADR 0131, "The Host sends the
list of every sub-agent and which of them run", has the contract.

## Problem

The phone decided which sub-agents run from the Entries it holds: a thread
row ran until a Notice named it. This was wrong in three cases:

- A sub-agent wakes after its Notice, when a background task of its own ends.
- A sub-agent that waits on its own background task is not done.
- A sub-agent can start sub-agents. The phone counted only the ones of the
  Pane's Agent.

Only the Host can read a sub-agent's own Transcript, so only the Host can see
these facts.

## Decision

- **The phone declares `subagents` in its `hello`.** The Host then sends the
  Pane's feed the whole list of sub-agents at every depth, each time it
  changes, and no `thread_activity`. The last list replaces the ones before.
  A `head` of a new conversation drops it.
- **The phone has no rule of its own.** The Status row counts the entries
  that run, at every depth. Its sheet lists each running one under its
  parent, and a parent that does not run is listed, dimmed, when a running one
  is under it. A thread row runs when the list says that its thread runs. A
  thread that the list does not have does not run.
- **A sub-agent's chat reads its Pane's list.** The Host sends the list only on
  the Pane's feed, so the Thread Screen follows its Pane's feed too. The route
  names the Pane.
- **A nested sub-agent opens with the Pane's conversation as its parent.** The
  Host finds a sub-agent at any depth from the Pane's conversation.
- **A Host with no list shows no count.** With an older Host, the Status row
  has no count and no thread row runs.
