---
fragment: 61425a46
generation: 0001
branch: muxify-propose-read-mode-for
---

+ Agent
  A coding-agent CLI (Claude Code, Codex, OpenCode or Pi) running in a Pane, which reports its Status to Muxify through its Extension. The agent's own conversation is a "conversation", never a Session.
  avoid: bot, assistant, agent session
  under: Agents

+ Status
  What an Agent is doing: working (a turn is running), blocked (waiting for the user to answer an Approval), done (the last turn ended) or failed (the last turn ended with an error). An Agent that has not run a turn yet has no Status.
  avoid: state, idle
  under: Agents

+ Extension
  The file or plugin folder installed into an Agent's own plugin or hook system that reports the Agent and its Status to Muxify.
  avoid: integration, hook (when you mean the whole file), plugin (when you mean ours)
  under: Agents

+ Transcript
  The file in which an Agent's own CLI stores one conversation. Muxify reads it and never writes it.
  avoid: log, history, session file
  under: Agents

+ Entry
  One message, tool call or tool result in an Agent's conversation, with an index that never changes. A turn holds many Entries.
  avoid: line, record, event, turn, message (when you mean the Entry)
  under: Agents

+ Chat View
  A Pane where an Agent runs, shown as a native chat of the Agent's conversation. In it, the user reads the Entries and answers the Approvals.
  avoid: Read Mode, conversation mode, chat mode
  under: Agents

+ Terminal View
  A Pane shown as its terminal, as Muxify has always shown it. Every Pane has a Terminal View; a Pane where an Agent runs also has a Chat View.
  avoid: raw view, terminal mode
  under: Agents

+ Approval
  A question from an Agent that waits for the user: a tool permission, a choice question, or a plan to accept. The first answer wins, from a Chat View or from the terminal.
  avoid: permission prompt (when you mean all three kinds), ask, request
  under: Agents

+ Chat Adapter
  The part that turns one kind of Agent into Entries, Status and Approvals, and takes the user's answers back to it. Muxify has one for Claude Code and one for Codex; any other Agent can bring its own.
  avoid: decoder (when you mean the whole), integration, connector, Extension (which only reports)
  under: Agents

+ Conversation Feed
  The Host Server's live stream of one Agent conversation: its Entries after an index the app names, its Status, and its open Approvals.
  avoid: transcript stream, chat subscription
  under: Agents
