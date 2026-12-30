# The Connection Screen uses the moving text M

Revised on 2026-12-29. The same mark now appears at launch and inside a Topic.

## Problem

The launch picture and the Connection Screen used different pictures.
A slow Host kept the user from Home. A list of connection steps gave
technical details without telling the user what to do.

## Decision

The still launch picture shows the complete M in light or dark colours.
The animation starts with the same M. The app allows two seconds for
the Last Place to open. It shows no connection details during that time.

A public page can open while its Host connects. If the Session takes
longer, Home shows the saved rows. The last card says “Opening…”.
A later answer prepares the Session. Only a tap takes the user to it.

When the user opens a Topic, the title and Back stay available. The M
occupies the place of the first paint. The messages under it follow
the stages in ADR 0110. A refusal offers its action immediately.

## Consequences

Once the Pane has text, a reconnect leaves that text in place.
The Session title reports the Outage. A failed page keeps its Live Page.
