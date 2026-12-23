# One Link Rule for every view of a Pane

A tap on a link in a Pane opens the page in the Web View, as a Phone Tab of the Pane's Window, in the Chat View as well as in the Terminal View. [ADR 0055](0055-a-tap-on-a-link-opens-a-phone-tab.md) did this for the Terminal View only.

Before this, the Chat View gave a markdown link to iOS with `Linking.openURL`, so a link opened in Safari and the user left the app. A URL in a user bubble, in a command's output or in a tool result was plain text and had no tap. The same line was a link in one view of a Pane and text in the other.

We decide the following.

- **One module decides.** `src/browser/link-rule.ts` has `linkOpen(url, source)`, and every tap on a link in a Pane goes through it. An http or https URL is a Phone Tab, from both views. Any other scheme, such as `mailto:` or `tel:`, goes to iOS from the Chat View, as before, and stays the program's click in the Terminal View, as before. `isWebLink` moved there from `tabs.ts`.
- **One finder of bare URLs.** `URL_SHAPE` and `SENTENCE_END` are in the same module. The row finder of the Terminal View (`row-links.ts`) and `webLinkRuns` for Chat View text both use them, so a URL has the same shape in both views, with the end of a sentence cut off.
- **Bare URLs are links in every Entry text.** User bubbles, command bubbles, command output and the text of tool calls and tool results mark bare http and https URLs. The URL that the user wants most, the address of a dev server, is printed by a command and not written by the Agent. In the Terminal View it was a link already. A link is a nested `Text` in the text that the user can select, so the selection of ADR 0052 works as before. Markdown links in Agent text and in the Approval Card are links as before.
- **The view does not open the link.** `ChatMarkdown`, the rows and the Approval Card get `onLink` and do not call `Linking`. The Terminal Screen opens a Phone Tab of the active Window, or gives another scheme to iOS.
- **The Thread Screen has the Window.** The `chat-thread` route has the id of the Window of the Pane, and a thread opened from a thread keeps it. A web link in a thread goes back to Home with `dismissTo` and pushes the Web View over it. The stack is then the one that the same tap in the Terminal View makes, and Back from the page goes to Home (changed on 2026-12-16: Home shows every Host's Board, so the Host Screen is not under the Terminal Screen). A route with no Window, from before this, gives the link to iOS.
- **A long press is as before.** A tap opens a link. A long press selects text, in both views. (Changed on 2026-12-22 by [ADR 0100](0100-a-long-press-on-a-chat-link-opens-a-link-menu.md): in the Chat View a long press on a link opens a link menu.)
- **The Web View has a Page Options menu.** It is between Reload and Close Page, and it has **Copy Link** (the address the page has now, then a Note), **Share…** (the iOS share sheet) and **Open in Safari**. Open in Safari is off for a Host-only address, because Safari cannot reach the loopback of the Host.
- **A file path is not a link.** A path such as `src/app/terminal.tsx:603`, and a `file://` link in plain text, stay text. A Web View cannot show a file of the Mac.

## Considered Options

- **Markdown links only.** Rejected: a URL printed by a command would be a link in the Terminal View and plain text in the Chat View.
- **Open a link in the Chat View with a sheet, or leave it to Safari.** Rejected: the page is lost when the user leaves it, and a Phone Tab is a Live Page that keeps its form and scroll.
- **A link menu on a long press.** Rejected: a long press would then not start a selection on a link. Copy Link is in the Web View's menu.
- **Replace the Thread Screen with the Web View.** Rejected: Back would go to the thread, which is not the stack of the Terminal View. `dismissTo` the Host Screen and `push` keeps one stack for both views.
