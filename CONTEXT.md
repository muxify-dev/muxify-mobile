# Muxify

An iOS app for attaching to tmux sessions on remote machines over SSH. It is an
Expo/React Native probe of the stack that `remux` (a native Swift app) already
proves natively — built to find out whether Expo's Liquid Glass UI and
`expo-libghostty` can reach the same place.

## Language

### Connecting

**Host**:
A saved, named description of a remote machine — address, port, user, and which
Identity authenticates to it. Persists whether or not anything is connected. The saved Hosts have an order,
which the user sets on the Hosts page (Settings › Hosts, Edit), and Home shows them in it.
_Avoid_: Server, box, machine, target

**Host row**:
The row "Host" with a menu of the shown Hosts, above the Title in New Topic and above the folders in New Session at a
folder. It picks the Host that the new Topic or Session goes on, and starts on the first shown Host. After the Topic is
made its Host is fixed, and the row is gone. With one Host shown there is no row (ADR 0112).
_Avoid_: Host picker, Host chooser

**Host name mark**:
The Host's name, drawn in grey at the end of a card's line or a Session row's line on Home, smaller than the title. It
shows on the rows of every shown Host, and only while more than one Host is shown. VoiceOver and the card's menu name
the Host then too. The header of a Terminal, a Chat View or a Web View starts its second line with the same name, and
the Title Sheet, the Edge Drawer, Add a Session and Move to Topic show it (ADR 0111).
_Avoid_: Host colour, Host tint, Host label

**Disabled Host**:
A saved Host that the user turned off: Turn Off in its row's menu on the Hosts page
(Settings › Hosts), or the On switch in its Host form. It stays in that list, marked Off,
and keeps its credential and records. The app
shows it nowhere else and opens no Connection to it: a Connection in use ends when it is turned
off, an attached Session on it is disconnected, and Reconnect on start skips a Last Place on it.
Turning it on again undoes all of it. The Hosts the app uses are the saved Hosts that are not
disabled.
_Avoid_: Hidden Host, paused Host, inactive Host

**Hosts page**:
Settings › Hosts, which one row at the top of Settings opens: every saved Host in the order
Home shows them in, with Edit (drag to order, delete) and ＋ (add) in the bar. A tap on a row
opens the Host form, which also has the On and Show on Home switches and Delete Host. A long press
on a row has Show or Hide on Home, Turn On or Off, Copy log and Delete Host.
_Avoid_: Host list, Hosts section

**Identity**:
A stored SSH credential — a password or a private key — owned separately from
any Host so one credential can serve several.
_Avoid_: Credential, auth, login, key (when the record rather than the key material is meant)

**Link Fault**:
One named link problem the app can cause on purpose. The same catalogue describes
what it affects and what the user should see. See ADR 0114.

**Test**:
A Link Fault that is on, with its Host, settings and end time. Stopping a Test
releases the messages that it holds.

**Connection**:
One live SSH link to a Host. Held by the app rather than by a screen: leaving
the Terminal Screen, going Home and backgrounding Muxify all leave it up.
Muxify holds at most one per Host, and the Attach and the screens share it:
the Attach's Control Connection and each screen read are channels on it. It
ends when the transport is lost, when its keepalive goes unanswered for about
15 s, when a foreground check gets no answer in 8 s, when a busy tmux
stays silent past the limit in ADR 0028, a minute
after the last screen read once no Attach holds it, or, when the app comes back
from the background with no Attach on it, when its Host Server does not answer
a ping within 8 s. A Connection that passes the ping stays, and its Listing
subscribes again on it. Muxify writes nothing to the Host Server while the app
is in the background. See ADR 0007, ADR 0012 and ADR 0031.
_Avoid_: SSH session, link, socket

**Host CLI**:
The `muxify` on a Host, which keeps that Host's Topics. The phone and desktop
Muxify read and change them through its Host Server. Both install and update it
in `~/.local/bin`; on a Mac with Muxify.app it is the app's own.
_Avoid_: desktop CLI, desktop Muxify (when you mean the `muxify` command), remote helper

**Host Server**:
The Host CLI serving the phone over one channel of a Host's Connection, for as
long as the Connection lives. Through it Home and the Topic Screen
show the Host's changes as they happen. When it cannot run, the Host's section
on Home shows only Sessions and says why Topics are unavailable. When the cause can
pass, as with no answer in time or repeated stops, the next return from the
background, or a use of the Connection a minute later, starts it again. See
ADR 0025 and ADR 0033.
_Avoid_: daemon, remote server, helper

**Fingerprint**:
The host key hash recorded the first time a Host is reached, compared on every
later Connection to detect a changed key.
_Avoid_: Host key (which is the key itself, not its hash)

**In-app Tailscale**:
Muxify's own Tailscale node, signed in under Settings › Tailscale. A Host with
"Connect over Tailscale" on is reached through it, at its tailnet address or
MagicDNS name, with no Tailscale VPN on the phone. Nothing else on the phone,
the Browser Tabs included, goes through it. See ADR 0045.
_Avoid_: VPN, Tailscale app (for the node in Muxify)

### Multiplexing

**Session**:
A tmux session on a Host, named by tmux. Outlives every Connection attached to
it — the reason this app exists. Always a tmux session; never the SSH link.
_Avoid_: tmux session (redundant here), workspace, screen

**Window**:
A tmux window inside a Session, addressed by index.

**Topic Window**:
A Window as an open Topic shows it, on a Host that declared `topic-windows`: a name, a Folder label and its Panes, in one list with no Session rows. It is a tmux Window of one of the Topic's Sessions. The list follows the order of the Topic's live Sessions as the Host gives them, then the tmux Window index in each. The Title Sheet and the Edge Drawer show this list. A pick of a Topic Window in another Session switches the client to that Session. On a Host that did not declare `topic-windows`, the Title Sheet and the Edge Drawer keep one section for each Session.
_Avoid_: Session Window, tab, workspace

**Folder label**:
The short name on a Topic Window's row: the base name of its Session (the name before `/<topic-slug>`), such as `gs` or `client`. It names the folder where the Session started. A second Session of the Topic with the same base name shows as `gs 2`, for `gs+2`. A row shows it only when the Topic has 2 or more live Sessions. The Header's dim line shows it in place of the Session name.
_Avoid_: Session name (on a row), path, current folder

**New Window in…**:
The Options item and Grip action that opens a Window in a folder that the user chooses, for the Topic the Attach holds. It is the Add a Session sheet with other rows: In this Topic (each folder once, with its Windows), Worktrees, Session Paths, then the home folder `~`. A tap on a row sends the Host's `new_window` request with that folder. The Host uses the Topic's Session for the folder, and adds one when the Topic has none there. A long press on a row with a checkout offers New Worktree…, which sends `add_session` with a new Worktree. Only on a Host that declared `topic-windows`. New Window, which opens a Window in the attached Session, stays as it is.
_Avoid_: New Session, Add a Session (when you mean a new Window in a folder)

**Pane**:
A tmux pane inside a Window, addressed by index.

**Topology**:
The current tree of Windows and Panes under a Session, kept up to date by what
tmux pushes down the Control Connection rather than read when something needs
it. Which Windows and Panes exist, not where they sit — that is the Layout.
_Avoid_: tree, structure

**Layout**:
Where the Panes of one Window sit, as tmux's `#{window_layout}` string gives
it. The only honest source: tmux reports a zoomed Pane's own coordinates as the
whole Window. The Panes picker draws the Layout to its proportions, with a
floor under the smallest Pane so it stays a tile that can be tapped — see ADR
0004. The Layout Map draws the same diagram, small.
_Avoid_: Topology (which is what exists, not where it is), geometry

**Zoom**:
tmux's term for one Pane filling its Window on its own. Muxify attaches zoomed
by default, because a phone is too narrow to read two Panes side by side; the
Panes picker, reached from the Key Row, and Zoom Pane in the Options menu are where
it is turned off, and turning it off shows the real split — a Surface per
Pane, each laid out where the Layout puts it.

Muxify's is a *preference*, not tmux's flag: it says what a Session should
arrive as and what the switch asks for, while what is on screen follows tmux.
The two disagreeing is something the user can see, so every verb re-applies the
preference afterwards — except picking a Pane, in the Panes picker or with a
Pane Swipe, which carries it in the command instead. `select-pane -Z` has tmux keep the Window zoomed across the selection;
putting the zoom back afterwards would work too, and costs two round trips of
drawing the split it is about to throw away.

**Appearance**:
Whether the app is light or dark: System, Light or Dark, set in Settings.
System follows the phone's own light or dark setting. The app chrome takes the
iOS system colours in it, and the Surface takes the Light theme or the Dark
theme to match, so the two are always the same kind. See ADR 0018 and ADR 0091.
_Avoid_: mode, colour scheme (which is the phone's own setting)

**Theme**:
The colours the Surface paints with. A Theme paints only the Terminal View:
the chrome round it uses the iOS system colours (ADR 0091), and so does the
Chat View (ADR 0094). Each Theme is light or dark. The user
chooses a Light theme (Solarized Light, Gruvbox Light) and a Dark theme
(Ghostty Default, Dracula, Gruvbox Dark Hard), and the Appearance decides
which one is in use. A change, in Settings or on the phone, repaints the
Surface at once. The Theme's colours are reported to tmux each time the phone
is the screen in use: at Attach, when the user picks a Pane, Window or
Session, on the first key after another screen took the Window, and when the
app comes back from the background. So a program such as NeoVim that asks for
the background gets the colours of the screen whose user acted last. See
ADR 0018 and ADR 0026.
_Avoid_: colour scheme, skin

**Scrollback**:
The lines a Pane has scrolled off the top, kept by tmux and bounded by its
`history-limit`. It belongs to the Host, not to the Surface: the Surface only
ever holds what it has been painted, so there is nothing behind what is on
screen for it to scroll. Reached by dragging, which paints a window of the
Scrollback over the Surface and puts the live Pane back at the bottom.
Without a Connection a Pane can scroll through the newest 2,000 rows the
phone has shown for that Pane. The phone keeps those rows only in memory.
_Avoid_: history (which is the shell's), buffer

**Attach**:
Opening a Control Connection onto a Session, and the thing that holds it
afterwards. Attach itself only ever attaches, never creates — but Muxify can
make a Session first, at a folder, from Go to and from the **＋** menu of
Home. Rename and kill are still refused. See ADR 0005 and ADR 0024.

It is what the *app* holds, not what a screen does: one Attach owns the
Connection, the Control Connection, the Client and its size, the Topology, the
Session name, current Topic and its last read, and a view per Pane. It outlives
every screen that draws it. A Session switch sets its Session and Topic together.
A new Session or Topic pick replaces a waiting pick, even on another Host.
The Title Sheet shows which pick waits for the link. Tap it again or leave
to cancel it. A switch already sent finishes before the newest pick runs.
A plain pick of the current Session changes nothing. A different Session keeps
the Topic when the last Topic read includes it. An unrelated Session clears the
Topic. An explicit Topic pick sets that Topic. Last Place stores the result.
The Terminal Screen subscribes to whichever one is current. On Home, the row
of its Session offers to end it. See ADR 0007.

**Recent Session**:
Muxify's memory of a Session this phone has opened, and when it last did. Not
the Session, which lives on the Host and outlives every Connection — the
memory. It is not a list on a screen. It helps choose the Session that a Topic card opens. On a Host Server
without `go-to`, it also ranks the running Sessions in Go to, newest first. The user cannot remove one, and a memory of a
Session that the Host no longer has changes nothing.
_Avoid_: workspace, saved session, history, Recent Sessions list (the old list on the Host Screen)

**Last Place**:
Where the user was when Muxify last closed: the Host, the Session and the Topic
the Attach currently holds, if any. The app writes it each time an Attach reaches its
attached phase or switches Session, and clears it on Disconnect. With Reconnect
on start on, the app has two seconds to show the Last Place. A public page
opens directly. A slow Host leaves the user on Home. The user can tap the
card to open the Session when it is ready. A late answer cannot move the user.
A Disconnect means "do not take me back", so the next cold start opens Home.
_Avoid_: last session, resume point, saved state

**Last Opened**:
The Topic or the Session that the phone opened last, on any Host. There is one
for the whole phone. The Attach writes it at each arrival, whichever way the
user came. Unlike the Last Place, a Disconnect keeps it, and nothing opens it
again. With **Mark Last Opened** on in Settings, Home tints its card (ADR 0115).
_Avoid_: last place, recent, current card

**Go to**:
The field in the bar of Home, and the one list it shows in place of the
sections while it has the keys. On Home the list has
one group for each open Host, in the Settings order, and each Host ranks its
own group. The List Keys go from the end of one
group into the next. See ADR 0077. The field is there from the screen's first
frame, before the Host is ready, so the page does not move when the Topics
come. It stays while another screen covers Home, so a Back or a
back swipe to it shows the field from its first frame too. A Go to opened before then says it reads, and reads when the Host is
ready. A Host Server with `go-to` ranks the Topics
and Sessions Sources of the Mac's Go to… palette. The phone sends the query,
the current Session on that Host. It shows the sections,
rows and matches in the Host's order. A Topic opens its card. A Settled Topic
or Dormant Board Session reopens, and a long press on a Dormant Board Session
offers Reopen and Start Fresh. A long press on a row with a folder (a running
Session, a Session Path or a Worktree) offers Copy Path, and in the Go to sheet
over the Terminal Screen also Paste Path, first: the sheet closes and the path
goes into the active Pane, at the prompt in the Terminal View (quoted only when
the shell would split it) or after the Composer Draft's text in the Chat View.
Nothing is sent. A folder typed with a leading `~` or `/` appears after the Host's rows.

On a Host Server without `go-to`, the phone lists its running Sessions first
and then the Host's ranked Session Paths and Worktrees. The phone matches the
running Sessions and puts its Recent Sessions first.

A tap on a running Session switches the Attach to it, with the Attach's Topic
membership rules. A tap on a path goes to the Session in no Topic that runs
there, which has the name of the Session Path. If none runs, the Host makes
one there, and the Attach opens it. A long press on a path offers New Session
here, which makes one more Session there with the next free name (`+2`). Each
Session the phone opens is a visit. The Host records the visit for the
Session, its Topic and its Session Path. An older Host records folder visits.

The phone keeps the last list of each Host for an empty field and shows it at
once. A new answer from the Host does not move rows that are on show: it shows
when the user types or closes Go to. A pick that makes a Session is a Host
Write. It waits for the Connection while Home has the focus, and
sends nothing after the user leaves.

The Terminal Screen and the Web View have no Go to field. ⌘P or the Go to
Grip action opens Go to as a sheet over that screen, with its own field that
has the keys at once and the same rows, List Keys and picks as Go to on
Home, for the one Host of the Attach (ADR 0077). Home is not on the way. Cancel, or Escape on a physical
keyboard, closes the sheet and shows the screen under it as it was: the
Terminal Screen, or the Web View with the same Live Page. A pick closes the
sheet and ends on the Terminal Screen of that Session, or on the page of its
Place's Tab, in the place of the screen the sheet was over, so one Back goes to
Home. See ADR 0059.
_Avoid_: search, command palette, quick open, switcher

**New Session at a folder**:
The item of the **＋** menu that shows the Go to list with the Session Paths,
the Worktrees and a typed folder only. A tap always makes a Session in no
Topic there, with the next free name. The Host row above the list picks whose
folders it shows.
_Avoid_: New Session (the old sheet, which asks for a name and no folder)

**Home**:
The first screen, and the only screen that shows a Host. Its Board view is one
list of the cards of every Host that is on and not hidden, sorted by sort key
(ADR 0082). Its Sessions view is one list of the Sessions of every such Host,
by activity and frozen while on screen (ADR 0085). Home's ⋯ menu has one submenu for each Host
with the Host Options: New Session, New Topic, Mark All as Read and Hide.

One view control, Board | Sessions, sets the view, and the phone remembers it
(`homeTab`). The Board view shows Pinned, the cards above the Bench line, one
Bench row and one No Topic row, each with the cards of all Hosts. The Sessions view shows
every running Session of every Host, the most active first, with its Topic under
the name, and no Bench. Its order is computed when the view comes on screen, and
holds until a pull to refresh: new Sessions go at the end (ADR 0085). The Sessions view lists the Sessions of every Host, also of a Host whose Config
shows only the Board on the Mac (`sidebar.sessions` off). In the Board view, a
Host whose Config shows only Sessions (`sidebar.topics` off) lists its Sessions
under its name. A Host with no Host CLI,
or an old one, shows only Sessions, with a line above them that says why. A
tap on the view control changes the view, and so does ⌥⌘T. Home has no
sideways swipe that changes the view. A card has no swipe action: its
long-press menu has Mark as Read and Mark as Unread. A swipe action takes a
finger only: with a pointer, the row's menu has the same action.

Home does not show where the Attach is: no row shows its phase, and the closed
Bench row hides every card below the line (ADR 0074). The row of the Session
that the Attach is on looks like any other, and a swipe on it or its menu
offers Disconnect. It is found by tmux's id of the Session, so a rename on the
Mac keeps it. With Mark Last Opened on, Home tints the card of the Last Opened,
or the closed Bench or No Topic row over it. The tint says where the user
stopped, not that an Attach is there (ADR 0115).

Home reserves a line below **Hosts** (ADR 0087). At 8 s the line names the slow Host in amber.
At 18 s it says the Host does not answer. At 60 s it shows "No answer · Try now" in red.
The line applies to every Host with the same problem, even one with no cards. A tap starts one
try per affected Host. The line says "Trying now…" for at least 1 s and "Still trying…" from 8 s.
A Topic that takes 8 s to open counts as a Host Outage even if the Listing keeps arriving.
Home, the Session switch and the Connection Screen count from the same tap.
An Outage dims only the rows of the affected service. Each card keeps its icon, its menu and its tap.
A dimmed card opens immediately. The Attach tests the Connection when it opens.
While a card moves, the
bar's title says "Moving {title}", and Cancel is in the bar in place of ⋯. A row that stands in for a list that has
nothing to show yet, as "Checking Topics…", stays where the list will be. The line that says why a Host shows only
Sessions stays above the Sessions, because it does not go away.

Its bar at the bottom has the Go to field and the **＋** menu, with New Topic
and New Session at a folder. Both start on the first shown Host, and the Host
row picks another one (ADR 0112). The Terminal Screen has no bar. Settings is the gear at the
top left. Edit Host and the Title Sheet's lists are in Settings. See ADR 0024.

The fixed navigation order is Home, then the Terminal Screen. Home is the
root: no drag right goes back from it. Back from the Terminal Screen, the Web
View or a thread goes to Home. Disconnect, Go Home and the Grip action Home go
back to Home and scroll to the first card of that Host in the Board view, or to the first Session of that Host in the Sessions view (ADR 0082, ADR 0085).
Native Back has a chevron only and moves up one level without ending the Attach.
Cold reconnect and direct Terminal entry construct the same parent screens.
Adding, editing, deleting, and ordering Hosts is in Settings.
_Avoid_: Host Screen (the old screen of one Host, ADR 0078), Sessions screen,
Host page, Board tab and Sessions tab (they are views), Configure panels (the
old choice of lists), panels

**Touch hold**:
What keeps the rows of Home from moving under the user's finger (ADR 0081). It
holds the order of the rows, not their content: a mark or a status shows at
once. A rename counts as a move, because a long name can wrap. While a finger is on the list, or a scroll that it started still
slides, the order does not change, and the newest order shows when the list
stands still. A Listing that moves a row (one is dropped, has another place or
another height) shows only 0.5 s after the last change that moved rows, at most
2 s after the first. The user's own action, and the Listing that a write of
the user brought, show at once (the second at the write's answer). The header of a section is not held.
On the Board's one list, a change of order that would move a row on screen (or a row above that shifts one, or whose
height changes) waits whatever the time, behind Show in the Waiting changes menu, whose badge counts the waiting changes (ADR 0083, ADR 0088);
nothing is drawn over the list. A change that moves no row on
screen shows by itself. Show, a pull to refresh, and leaving Home, apply them, and so does a tap on a card that the Host removed. A Host that has not answered yet is not seen by the hold: its first answer joins the list at once, or at the lift under a finger (ADR 0089). A Listing
that the user saw as old (a cached start, a Host that showed as not live) shows at once on its first push; a new
subscription that showed no state does not. The hold keeps each Host's Listing: the user's own write to a Host (a card's order or a Session Action such as Bench and Unbench), its refresh and
the 3 s after a write's answer act on that Host's Listing alone, and another Host's waiting change stays behind Show. An
own change or a refresh under a finger shows at the lift.
_Avoid_: freeze, lock, debounce

**Listing**:
What a Host last said its Topics and Sessions were. The Host Server pushes a new
Listing whenever it changes on the Host, and Home draws it at once,
except the order of its rows under a Touch hold: the answer it holds stays on screen, its rows still tappable, until the next
one arrives. Only the first Listing of a Connection has nothing to show and a
spinner to stand in for it. The phone knows the Listing on screen is the
Host's now while a subscription made after the last doubt has delivered it and
still runs. The doubt begins when the app goes to the background, when the
subscription ends, when the Host Server stops being live, or when the
Connection closes. A push from a subscription that ran before the background
does not end the doubt: only the first item of a new subscription does. Home reports an
Outage below Hosts. The rows stay available until the Host answers, even if a read fails or the
Host Server cannot run. A saved Listing supplies the rows after a restart. A tap on a Topic
that the newest Listing no longer has says that the Topic was closed.
_Avoid_: sessions (which are the Sessions themselves), fetch, cache

**Host Problem**:
Why the phone could not use a Host the last time it tried: the Host did not
answer, refused the Identity, or presented a key that was refused. One per
Host. The Connections keep it, because every use of a Host goes through them.
Any use that reaches the Host clears it, even one the Host refuses. While Home is in focus, a Host that did not answer
is tried again by itself, by the Link Watch's Backoff and on each return to the foreground (ADR 0090). Home shows it below Hosts (ADR 0087). Try again reads the Host again, and the
reads that met the Host Problem do not show it a second time. On the Terminal
Screen the Cover says why the Attach stopped. A refusal from a Host that
answered is not a Host Problem: the screen that asked shows it.
_Avoid_: connection error, offline, unreachable (which is one kind of it)

**Outage**:
A wait that has lasted at least 8 s, or a refusal. It names the Host, the cause, the time the wait
began and the stage. The stages are slow from 8 s, not answering from 18 s and needs you from 60 s
or at once for a refusal. The cause says which records it affects (ADR 0110). A changed host key
is a safety question outside these stages.

**Link Watch**:
The shared Swift rule for a lost link (`LinkWatch.swift`, through `src/tmux/link-watch.ts`). It holds no clock and does no I/O: the Attach and
Home's hold give it each end of a try and the time, and it answers when to try next and what the user sees. A Link is
`up`, `suspect` (lost for less than the Grace Time), `down` (lost longer) or `refused` (a retry cannot help). A refusal ends the retries. The Session title stays quiet for the Grace Time
unless an action waits for the link. Then it shows the stage of the Outage.
While a link is `suspect` or `down`, the content stays usable: no dim, no lock, nothing blocked that the Outbox can
hold. You can read, scroll, go back and type; keys and a Chat Say wait in their Lanes (ADR 0060, R10).
_Avoid_: reconnect rule, retry logic

**Grace Time**:
10 s from the first loss of a link, in which the Link Watch tries and shows no notice.

**Backoff**:
The waits between the tries of a lost link: at once, then 1, 2, 5, 10 and 30 s, and every 30 s after that with jitter
(+/- 20%). A return to the foreground and Try now start it again.

**Host Write**:
One change the user asks of a Host: New Topic, Edit Topic, a Go to pick that
makes a Session, Add a Session, the menu orders, drops and wakes of a Topic
card, Pin, Unpin, Forget, renaming, removing or killing a Session, renaming
or closing a Window, and Mark All as Read. The user never
sends it again blind: a Host Write that carries a Request is sent one more
time with the same id when no answer came, and any other is not sent again by
itself. While it runs, a second tap is ignored. It ends done, failed or
unsure. Failed means that nothing reached the Host or the Host refused, and
the user can send it again. Unsure means that a command may have reached the
Host and no answer came, or that the Host has the Request in doubt, so the
user checks before sending again: a sheet offers Check, which reads the Host,
and a card reads the Listing again. The Save button reports progress and offers Try again or Check.
The fields stay editable. A card reports the result on its own row.
See ADR 0020 and ADR 0021.
_Avoid_: request (a Request is the Host CLI command of a Host Write, with its id), save (for the general idea), mutation

**Host Read**:
One question the user asks of a Host, from the tap or keystroke until its
answer, its failure or a newer question: the Go to list, the hold of each open
section of Home, and the reads of folders and Topics that a sheet makes before
the user can act. A screen owns each Host Read separately, and each one is pending in the render
of the tap. The list header reports progress or offers Try again.
The last answer stays on screen until a new answer replaces it. Go to keeps
the rows that match the text and ignores replies for an older search. Try
again asks the same question again at once, and a second tap while it runs
does nothing. A read that meets the Host Problem says it only on a screen
that does not show the Host Problem itself, such as a sheet. A Host Read changes nothing on
the Host, so the phone can cancel it and ask it again freely. The Listing is a feed that the Host pushes, not a Host Read.
See ADR 0040.
_Avoid_: query, fetch, load, request (a Request belongs to a Host Write)

**Host Call**:
One request from the phone to the Host Server, sent through the Host door (`src/ssh/host-call.ts`). It is a read,
which only asks; a write, which is a Host Write with a Request id; or a change, which alters the Host and has no
Request id, such as a Say, an upload chunk or `mark_read`. It ends answered, failed or in doubt: a write whose
channel ended is sent again with the same Request id, and one with no answer to that, or past its Deadline, is in doubt (ADR 0021).
No code outside `src/ssh/` calls a Host Server: a lint rule fails it. The Outbox alone calls `door.write`. A Host Call is the unit that a Deadline bounds.
_Avoid_: request (a Request belongs to a Host Write), query, fetch

**Deadline**:
How long a Host Call waits for its answer. The Host door picks it from the kind of the Host Call, so no
caller can forget it: 10 s for a read, 20 s for a write and for a tmux verb (`DEADLINE_MS`). The wait counts from the
call, the connect included. A read past its Deadline fails, with Try again. A write or a verb past it is in doubt,
never failed, and a late answer still applies: it moves the Outbox Entry from in doubt to confirmed or refused. A
write whose Connection did not open by then fails, and is never sent. The verb's Deadline is the verb Lane's. The
conversation feed and the ping keep their own timing: they are not Host Calls.
_Avoid_: timeout (a timeout is what the Deadline does when it is reached), TTL

**Screen Frame**:
The part of a screen that the user acts on before its content comes: the
header with Back, the title and Options, the view control and the Go to bar. It shows
in the render of the tap and takes taps and keys at once. The content area
shows its progress line, and its rows mount a few at a time, after a push
ends. See ADR 0041.
_Avoid_: chrome, skeleton, shell

**Client**:
tmux's own term for what an Attach creates. Muxify's is a *control* client: it
has no terminal, renders nothing, and holds no Session option of its own. A
Session can have several Clients and tmux keeps each one's size separately — so
a Client's size is not the Session's size and not the Surface's. Muxify's is
the phone's screen with the keyboard down. While the active Pane uses the
alternate screen, it fits above the keyboard instead. Returning to the normal
screen restores the full height even if the keyboard stays up (ADR 0008). Under tmux's `window-size latest` the Window takes the size of the
latest Client, and a laptop that types becomes it. So Muxify claims the Window
with every size it asks for, and again on the next key typed on the phone after
another Client has taken it. An Attach does not wait for a Surface: until a
Surface reports a grid that has stopped moving, the Client says no size, and
tmux leaves the Window at the size it has. So a Place's Web View, opened with
no Terminal Screen under it, does not resize the Mac's Window.
_Avoid_: viewer, terminal, connection

**Slide**:
How far the Window is pushed up under the keyboard, so the row being typed on
stays above the keys: nothing for a Pane with three lines on it, everything the
keyboard covers for a Pane full to its last row. On the normal screen, the
Window keeps its full height and the Slide hides the covered part. The top
clip edge hides a partial row. On the alternate screen, the Window fits above
the keyboard and needs no Slide. A Selection holds the Window size and Slide
until it ends.
_Avoid_: scroll (which is the Scrollback's), offset, keyboard avoidance

### Topics

These words come from desktop Muxify and keep its meanings. The phone reads and
changes a Host's Topics only through its Host CLI, and never writes the record
files itself.

**Topic**:
One thing the user wants to get done, such as "Fix reward drop bug in GS". It
groups Sessions with no limit per folder or repository. Home shows
the Topics of a Host in the order that the Mac shows them.
_Avoid_: task, project, workspace, thread

**Topic Place**:
Where the user was in one Topic on this phone: its Session, Window, Pane and, if
the Web View was on top, the Browser Tab and how far the page was scrolled. The
phone keeps one for each Topic of each Host. It is the phone's own: the Mac
moving tmux's active Window does not move it. The Attach writes it while it holds
the Topic, when the Session, the active Window, the active Pane or the shown Tab
changes. Opening the Topic again goes back to it, also when it is the Topic
that the Attach still holds: the Topic Place's Session
while the Topic lists it live, then its Window by id, else by index and name,
then its Pane. When it has a Tab that the Host still lists, the Web View opens
again; a Tab the Host lists no more leaves the user on the Pane. A Topic picked
in the Title Sheet's Topics list goes back to it too. A Window or Session pick
in the Title Sheet's rows, a Pane Swipe and the Panes picker only write it. A
Disconnect keeps it; deleting the Host removes it. An Attach with no Topic
keeps a Session Place in the same way. See ADR 0020.
_Avoid_: last place (for one Topic), position, bookmark

**Topic Note**:
An optional line of text on a Topic that says what the user was doing there,
such as "Repro with seed 4411, then bisect". The user sets, changes or clears it
on the Mac, or in Edit Topic on the phone, which a Topic card's long-press menu
opens. A Topic card shows all of it on its own line.
_Avoid_: next step, comment, description, memo

**Dormant**:
An open Topic that has no live Session but remembers Sessions, or a Board
Session with no live Session, for example after a tmux restart. Home
shows it dimmed at its place: a Dormant Topic with "No live Sessions",
a Dormant Board Session with "Dormant". The phone offers Reopen, Start Fresh
and Cancel when its card is tapped. After a successful wake of a Topic it reads
the Topic once and opens a Session; after a wake of a Board Session it opens
the Session the Host names. A failed read can be retried without another wake.
The long-press menu wakes it in place and refreshes the Listing.
_Avoid_: inactive, sleeping, suspended

**Empty**:
An open Topic that has no live Session and remembers no Session: the user
stopped, removed or moved away its last Session. Home shows it dimmed,
with "No live Sessions", the same as a Dormant Topic. A tap opens Add a Session.
Cancel leaves the Empty Topic on the Host.
_Avoid_: Dormant (when it remembers no Session), blank, cleared

**Sort key**:
The string that a Host gives each card of its Board and its Bench line, so that
two cards, also of two Hosts, have an order (ADR 0082). It is `0-9A-Za-z`, never
ends in `0`, is at most 64 characters, and sorts in byte order. A move on
Home puts a new key between the keys of the two cards that the card lands
between, and sends it with `put_card` to the Host of the card. A Host that
sends no keys is one block at the end of each group.
_Avoid_: rank, index, position

**Bench line**:
The one line in a Host's list of the cards that are not Pinned. The cards
above it show, and the cards below it are the Bench. The Host keeps it, so the
Mac and the phone show the same split. The Mac moves it any way it likes: the
phone does not move it, and draws it as the Bench row, between the two lists. A card that New Topic, Unbench or Unpin puts in the one list goes last above the line of
every shown Host, and the Host takes its line along when it must (ADR 0113). It has no count and no marks. A Host CLI that still sends In Play, with
places and Guests, or the flat Topics list of a Mac from before that, is too
old: the phone offers the update.
_Avoid_: In Play, Guests, Open Place, fold

**Unbench**:
The Action on a Benched Topic that puts its card last above the Bench line. It
is the new name of Make a Guest, and the card menu of a Benched Topic offers it.
_Avoid_: Make a Guest, Fill

**Bench**:
The open Topics below the Bench line of their Host. Home shows those of all
Hosts as one Bench row, with no count and no marks, that opens to show their
cards, sorted by sort key. A Board
Session is never on the Bench.
_Avoid_: backlog, hidden Topics, overflow

**Bench peek**:
The Mac's card of its Location under the hidden Bench. The phone has none:
Home does not show where the Attach is, and a closed Bench row shows only
itself (ADR 0074). With Mark Last Opened on, a closed Bench row has the tint
when the Last Opened is behind it, and does not name the card (ADR 0115).
_Avoid_: current card, pinned card

**Unread on visit**:
The Mac's rule that showing a Pane makes its Agent read. The phone follows it
while the Terminal Screen has focus, for a Session in a Topic or in none. The
Panes it shows are every Pane of the active Window, or only the active Pane
while the Window is zoomed. While the Zoom preference is about to zoom a
Window again, the phone reads nothing, and reads the one Pane it then shows.
An entry reads every shown Pane: the Terminal Screen comes into focus, or the
Attach moves to another Session. After that, only a Pane that newly shows is
read, such as after an unzoom, a split or a move to another Window. The Chat View
shows the active Pane alone, so it reads only that Pane, and reads the others
when the Terminal View comes back. A Pane shown in the Chat View is a visit. A visit
does not clear a Topic's own Unread. Only a visit to an Empty Topic's page
does, which on the phone is the tap on its card that opens Add a Session. The
phone cannot read the Mac's Config, so it sends these reads also when
`notifications.manual_read` is on. Unlike the Mac, an Agent that finishes
while the phone shows it becomes Unread: the phone reads a Pane only when it
newly shows.
_Avoid_: auto-read, mark seen

**No Topic**:
The Sessions on a Host that belong to no Topic. The Board view of Home
shows them in a separate group after the Topics and the Bench. Its No
Topic row is one row for all Hosts: it shows the count and opens to list the
Sessions of every Host as one list by activity, frozen while the row is open
(ADR 0085). An empty group is
not shown.
_Avoid_: ungrouped Sessions, other Topics, Bench

**New Topic**:
The sheet that the **＋** menu of Home, or the Host Options of a Host's
section, opens, as New Topic on the Mac does. It has two steps. The first has the Host row and a title. Return, or Create,
makes an Empty Topic on the Host. An empty title makes nothing, and the sheet
says "Give the Topic a title." The second step is in the same sheet: a search
field and the Session Paths, Worktrees and typed folder of the Go to list,
which the sheet read when it opened. A tap adds a Session at that folder to
the Topic and opens it. A long press offers In a new Worktree. Add later
closes the sheet and leaves the Empty Topic on the Host. The list has no
running Session: Move to Topic… on a Session moves one into a Topic.

An error from the Host shows in the sheet, and the sheet stays open (see Host
Write). A Retry of the same title, or of the same folder, is the same
Request. If the Attach fails after the Host made the Session, Retry Attach
sends no second write.

On a Host CLI that is too old for Go to, New Topic is the sheet from before:
Save makes the Empty Topic and opens Add a Session for it, which confirms that
the Topic was created and offers Add later.
_Avoid_: Create Topic, Add Topic

**Edit Topic**:
The sheet that Edit Topic… in the Card menu opens, on the long press of a Topic
card or in Options. It changes the title and the Topic
Note. Save sends only the fields that differ from what the Host
last had, so a phone edit does not undo a different edit made on the Mac. A
field the Host refuses shows its error under it, the sheet stays open, and the
next Save sends only what still differs. Each field is one Request.
The Attach refreshes the Topic after Save and when the sheet closes.
_Avoid_: Topic settings, Topic properties

**Add a Session**:
The sheet that an Empty Topic card, Add a Session… or New Window in… in the Card
menu, or Choose a Session for the last Session of a Topic opens.
It reads the Host's folder choices once and groups them as In this Topic,
Session Paths and Worktrees. New Window in… uses the same sheet and rows. Search matches names, paths, branches and Also in
Topic labels. A tap selects a folder without a write. Create and open makes a Session at
that folder and opens it in the Attach.
The final row uses a typed folder, where a leading `~` is the Host's home folder.
It does not create a Worktree or move an existing Session. An old Host CLI
instead shows a Folder field and Create and open. Other read failures show Retry and keep
typed entry available. A Host write error keeps the sheet open. On a Host CLI
that takes a Request id, the phone picks the Session's name, and a second try
at the same folder is the same Request, so it makes no second Session. If entry fails
after creation, Retry Attach uses the saved Session name and sends no second
write. Cancel leaves any Session already made on the Host. Folder actions stay
disabled after creation. Cancel and dismissal are disabled while creation or
Attach runs.
_Avoid_: New Session (that sheet makes a Session in no Topic)

**Reopen**:
The Mac's Reopen Topic, which the phone asks of the Host with `muxify topic
reopen`: it makes the remembered Sessions, Windows, Tabs and Agents of a
Dormant or Settled Topic again. The Host answers when the Sessions and Windows
exist, before the Agents are up.
_Avoid_: Restore, Resume, Wake (the phone's word for Reopen and Start Fresh together)

**Start Fresh**:
The Mac's Start Topic Fresh, which the phone asks of the Host with `muxify topic
start-fresh`: it makes one Session with one shell Window in each Session Path
that a Dormant or Settled Topic remembers, with no remembered Windows, Tabs or
Agents.
_Avoid_: Reset, Restart

**Request**:
One change that the user asks of a Host through its Host Server, with an id
that the phone makes when the action starts. The Host applies a Request one time: a
second send with the same id gets the answer of the first and changes nothing.
So when the answer to a change is lost, the phone sends the same Request one
more time. If there is still no answer, or the Host says that the Request is
in doubt, the Host Write is unsure: the phone says that the change may have
reached the Host, and gives a way to check. It does not say that the change
failed. In New Topic and Add a Session, a Retry of the same input is the same
Request, unless the Host refused it. A Host CLI that is too old for Request ids gets the change with no id,
and that change is not sent again. See ADR 0021.
_Avoid_: retry (for the second send), idempotency key, transaction

**Board**:
The cards of a Host's open Topics and Board Sessions in one order, as the Mac
shows them: Pinned, the cards above the Bench line and the Bench. Home shows
it in its Board view, with the Boards of all Hosts as one list (ADR 0082).
_Avoid_: Topics list, Topics view, Topics tab

**Card menu**:
The long-press menu of a card in the Board view, and the Topic's menu: ⋯ shows
the same menu for the Topic of the Attach (ADR 0070). Each option has one menu,
the menu of the thing it acts on. It has sections, with a divider between them
and no empty section: wake (Reopen and Start Fresh, on a Dormant card), place on
the Board, Mark, edit, and the items that end something, last. A Topic card's
edit section has Edit Topic… and New Window in… on a Host with `topic-windows`,
or Add a Session… on a Host without it, on every Topic card, live, Empty or
Dormant. Edit Topic… opens the Edit Topic sheet with the title and the Topic
Note. Add a Session… opens the Add a Session sheet, which a tap on an Empty
card opens too, and New Window in… opens it to make a Window in the Topic and
open the Topic on it. Clearing a Note
is Edit Topic with an empty Note field: the menu has no item of its own. The
Mark item is Mark as Read on a card that shows unread, done or failed, and Mark
as Unread on every other card with something to read, a card with a working or
blocked Agent too: it sets the Topic's own Unread, which shows when the Agent
stops. The place section has Bench or Unbench (neither on a Pinned card),
Move…, and Pin or Unpin. A Topic
card ends with Settle… and Forget…, and Forget… has the destructive role. A screen that does not pass a handler leaves
its item out.
_Avoid_: context menu, action sheet, Topic menu

**Board Session**:
A Session in no Topic that has a card on the Board, live or Dormant. Unbench
in a Session's menu makes one: its card goes last above the Bench line, and
the Session leaves the No Topic row. Its card
can be Pinned or sit above the Bench line, but it is never on the Bench. The Host keeps it in its state database, so a tmux restart leaves its
card at its place as a Dormant card. Its long-press menu has the sections of the
card menu, with no Edit Topic…, Add a Session…, Settle… or Forget…: a Board
Session cannot be Settled, Forgotten, Noted or Tagged. A Dormant one has Reopen
and Start Fresh, Bench when it is not Pinned, which takes the card off the
Board, Move…, and Pin or Unpin. A live one also has Rename
Session…, Move to Topic… and, last, Kill Session…, which asks first, as the
Mac's card does. Its Mark item follows the card menu's rule, as on a Topic card. It has no mark of its own, so both act on the Agents of its
Session: Read clears their Unread, and Unread makes each Agent that is not
working Unread. Home cannot see whether the Session has such an
Agent, so Mark as Unread can change nothing.
_Avoid_: Locked Session, Lock, Guest Session

**Session Actions**:
The Actions in every menu of a live Session, in the groups of the card menu:
Rename Session… and Move to Topic…; then Remove from Topic for a Session in a
Topic, Unbench for a Session in No Topic with no card, or Bench for a Board
Session above the Bench line; and last Kill Session…, which asks first. A
Pinned Board Session has neither Bench nor Unbench: the user Unpins it
first. A row of the Sessions view, a No Topic row of the Board view and a
Session card in the Title Sheet offer them, once the Host
Server's Listing has the Session. ⋯ offers them for an Attach with no
Topic, and not for a Session of the Topic the Attach holds (ADR 0076). A live Board
Session's card offers them with no Bench or Unbench, which its own place
section has.
_Avoid_: tmux actions, Session commands

**Move to Topic**:
The sheet that the Session Action Move to Topic… opens. A New Topic… row asks
for a title, then the open Topics but the Session's own follow in Board
order. A tap moves the Session as one Host Write: the Session keeps running,
the Host renames it for the Topic, and a new Topic made from a Board Session
takes its place on the Board. An Attach on the
Session then holds the Topic, so the Terminal Screen shows it and writes its
Topic Place. A refusal keeps the sheet open with Retry, and an unsure move
offers Check, which looks for the Session in the Topic in the Listing.
_Avoid_: Add to Topic, Assign

**Session Place**:
Where the user was in one Session with no Topic on this phone: its Window, Pane
and, if the Web View was on top, the Browser Tab and how far the page was
scrolled. The phone keeps one for each Session of each Host, by the Session's
name, so a renamed Session starts with none. It is the Topic Place's twin, for
an Attach that holds no Topic: the same writes, and opening the Session again
from Home, from Go to or on a cold start goes back to it in the same
way. A Board Session's card opens a Session with no Topic, so it has one too.
A pick of another Session in the Title Sheet's Sessions list, and Choose a
Session after a Session ended, also go back to it, as a Topic pick in the
Title Sheet goes back to the Topic Place. When the Host's Host Server says
which Sessions the Host has, the phone deletes each Session Place whose
Session is neither live nor a Dormant Board Session. See ADR (draft) "A Place
belongs to a Topic or a Session".
_Avoid_: Session history, last Session place

### Terminal

**Key Binding**:
One key, or the prefix and the keys after it, that the Host's tmux has a command
for in its key tables. The app sends the whole sequence to tmux as one Batch,
and tmux runs the command. Every other key goes to the program in the Pane. See
ADR 0116.
_Avoid_: Keyboard Shortcut, which is a command-key chord that the app itself acts
on

**Temporary Client**:
A second tmux Client, with a terminal, that the Attach opens over the same SSH
Connection for what only such a Client gets: a mode of a Pane such as copy mode,
a menu, a list, a prompt or a popup. The Terminal View draws it over the Panes,
and it ends when that screen is gone. See ADR 0117.
_Avoid_: overlay client, popup client

**Control Connection**:
The single SSH channel running `tmux -C attach`, carrying Control Commands and
Pane output in both directions. It asks for no terminal, which is why tmux sets
no Session option for it. See ADR 0006.
_Avoid_: Shell Channel, PTY, control mode (which is tmux's protocol, not this
link)

**Control Command**:
One `tmux` command sent down the Control Connection and matched to the reply
tmux answers it with. The two that happen before there is a Session to attach
to — listing a Host's Sessions, and making one — are the exception, and go out
on a channel of their own.
_Avoid_: exec channel, one-shot

**Surface**:
The `expo-libghostty` view that renders the bytes Muxify paints it with and
reports typed input back. Owns VT parsing and the keyboard; Muxify only moves
bytes. There is one per Pane on screen, so an unzoomed Window has several —
each with its own grid, cursor and Scrollback.

It runs under a local patch — `patches/expo-libghostty.patch` — for the things
the published library does not offer and the app cannot do from outside it:
hiding the Accessory Bar, which covered the Key Row (see ADR 0003); telling UIKit
the view has a document behind its caret, without which a held delete key
removes exactly one character; reporting the size of a cell with the grid,
without which nothing outside the Surface can turn a touch into a cell; giving
the one-finger drag to Muxify, locked to one axis when it begins, as a scroll
or as a Pane Swipe; the Selection Layer, with Paste from the system menu and
from ⌘V on either keyboard; removing the layer of a surface it frees, which
ghostty leaves in the view with a pointer to the freed renderer, a crash on
the way back from a screen pushed over the Terminal Screen; and two promises
about its own readiness — nothing written to it is lost, and every
surface it builds underneath reports its grid — without which a Pane could be
left blank with no way to notice (see ADR 0009); and the link under a point,
asked with `linkAt` and answered with the URL or null, without a byte written
to the Pane, and the tap that ends on a link, which it takes before a tap can
raise the keyboard (see ADR 0055). Each hunk says why in place.

It reports its grid in whole cells, and the Pane it is given is not a whole
number of them — so there is a strip left over, which ghostty keeps at the
bottom and right. Anything mapping a point to a cell has to divide by the cell
and not by the Pane: the difference is a quarter of a point a row, which is
nothing at the top and a whole row by the bottom. See `cellOf`.
_Avoid_: Terminal, emulator, view

**Selection**:
The iOS text selection on a Pane: a long press selects the word under the
finger, and the handles, the loupe and the system menu with Copy and Paste are
the system's own. A long press on a mark in no word, such as the bullet that
starts an agent's line at the left edge, selects the next word on its row:
the mark alone is too small to see. A long press on a link selects the whole
link, also where tmux wrapped it over two rows, and while the Selection lies in
one link its menu adds Open Link, which goes by the Link Rule, and Copy Link.
It is how text leaves a Pane for another app. A Selection
holds its Pane frozen: the Pane's output is dropped and its picture stays
still until the Selection ends, and then the Pane is painted as it is now. A
vertical drag still moves a frozen Pane through its Scrollback, and a handle
held at the top or bottom edge does the same, so a Selection can be longer
than the screen. The keyboard goes down for a Selection and comes back after
it if it was up. A Selection ends on a tap outside it, after Copy or Paste, on a key
from the Key Row, on a change of Pane, Window or Session, and when the Attach
closes. A broken Connection or an ended Session leaves the Selection in place. Copy gives the text as it was typed: rows that tmux wrapped are
joined, and the spaces at the end of a row are dropped. A long press where
there is no text selects nothing and offers Paste. In a Pane whose program
listens for the mouse, the long press starts a Selection and sends no click.
A tap on a link, with no Selection open, does not start or end one: it opens a
Phone Tab. See ADR 0014.
_Avoid_: copy mode (that is tmux's, and is not used), highlight, mark

**Selection Layer**:
The read-only text view inside the Surface that iOS draws a Selection for. It
keeps no text between Selections. A long press asks Muxify for the rows on the
Surface, Muxify reads them from tmux with the capture that paints them, and
the Layer maps each row to the cells of the grid. Each row is known by its
line counted from the first line of the Scrollback, so it keeps that number
while output arrives. Part of the local patch to `expo-libghostty`.
_Avoid_: overlay, text view

**Back Swipe**:
A drag right that takes a pushed screen off and shows the one under it. Only
the left edge goes back, on every screen: a drag right that starts at the
left edge of the screen. A drag right from anywhere else is the content's. It
scrolls a page, changes the Pane on the Terminal Screen, opens a swipe action
or does nothing. It never goes back. UIKit alone decides where the left edge
is: its edge zone is about 40 points on an iPhone and 13 on an iPad. Each
layer with its own sideways drag waits for the Back Swipe, and gets the drag
when UIKit lets it go (ADR 0102). On Home, no drag right goes back: Home is the root
(ADR 0078). The Terminal Screen has
no Back Swipe while a Selection is open, because a handle can be at the
edge. Only a finger makes a Back Swipe. A two-finger scroll on a trackpad
never goes back: it is the content's sideways drag, wherever the pointer is.
With a pointer or a keyboard, Back is Back in the Header or ⌘[. Back in the
Header always works. The Back Swipe is UIKit's edge pop, so only a real
finger starts it, and no e2e drag can. See ADR 0034, ADR 0063, ADR 0080 and
ADR 0102.
_Avoid_: swipe back, edge swipe, pop gesture

**Pane Swipe**:
A horizontal drag of one finger on the Surface. A swipe left goes to the next
Pane of the Window and a swipe right to the previous one, in index order, and
past either end it comes round to the other: tmux's `select-pane -t :.+` and
`:.-`. The Zoom is kept. A drag begins only when the finger has moved more
than 20 points, the slop of the long press that starts a Selection. A finger
held to select that drifts less than that is still a long press, and no drag
takes it. On a Pane of a split that is not the active one, which has no long
press, a drag begins after the tap slop. A drag is locked to one axis when it
begins: horizontal when it sets off more than one and a half times further
sideways than up or down. See ADR 0035. It is a swipe when the finger lifts past the commit
point, a quarter of the Surface's width from where the drag began, or lifts
faster than 600 points a second the way the drag went. The phone gives one
light tick each time the drag crosses the commit point, out and back. In a
zoomed Window the Pane follows the finger: with it up to the commit point,
more slowly after. On a swipe it goes off the side, and the next Pane comes in
from the other side when its Surface has been painted. On no swipe it
springs back. Behind the Pane that moves is the terminal background. In a
Window that is not zoomed no Pane moves. A Window with one Pane has no Pane
Swipe: a sideways drag there gives no tick and is a vertical drag. Every other
drag is vertical and moves the Scrollback, or is the wheel for a program that
listens for the mouse. That program gets nothing from a horizontal drag. While
a Selection is open a horizontal drag is for its handles and changes no Pane.
A drag right that UIKit takes at the left edge is the Back Swipe, not a swipe
right: the Pane Swipe waits for it (ADR 0102). A drag that starts on the Grip
is still a Pane Swipe.

On iPad, a continuous two-finger scroll on a physical trackpad uses the same
axis lock and Pane Swipe thresholds. A horizontal gesture cycles from the
active Pane, also when the pointer is above an inactive Pane or at the left
edge: no scroll is a Back Swipe (ADR 0063). In the Chat View a horizontal
gesture is the Pane Swipe too, and a vertical one scrolls the conversation.
⇧⌘] and ⇧⌘[ go to the next and previous Pane in the same order. A vertical
gesture in the Terminal View scrolls the Pane under the
pointer when the gesture starts. It keeps
that Pane and its grid until the gesture ends. It does not select or focus the
Pane. Fractional lines belong to that gesture only. A vertical gesture during
a Selection scrolls only the Selection's Pane. A horizontal gesture during a
Selection changes no Pane.

Trackpad gestures stop when the Attach, Session, Window, active Pane or Layout
changes, when the app becomes inactive, or when the Terminal Screen loses
focus. In the Terminal View they are disabled while the Composer or a sheet is open, during a Pane Swipe
transition, and while keys cannot reach the active Pane (see Typing). Direct touch and click-drag do not enter this
trackpad path. Trackpad gestures add no momentum after release.

_Avoid_: page, slide (that is the keyboard's), flick

**Layout Map**:
The small diagram in the top right of the Surface area: the Window's Layout,
with the active Pane in the accent colour. It shows which Pane the zoomed
Window is on, and it follows a Pane Swipe. A tap opens the Panes picker. A
Window with one Pane has no map. Under the trial setting "Hide the Panes
picker" the map only shows for a moment after each Pane switch: a change of
the active Pane by any route, but not the Pane that an Attach or a reconnect
arrives on. It goes 1.5 seconds after the last switch, and it takes no tap
(see ADR 0100).
_Avoid_: minimap, Pane indicator, thumbnail

**Grip**:
The round Liquid Glass button at the right edge. It is 36 points wide, and
its centre is 22 points from the edge. On a phone it is in the middle of the
screen, where the thumb rests and just above where the keyboard comes, so it
stays in one place with the keyboard up or down. On an iPad it is three
quarters down. It is on the Terminal Screen and on the Web View, but not on
a phone on its side. The touch lands in a square of 44 points round it.

At rest it is two hairline rings, a light ring inside a dark ring, and it has
no glass. So the content under it shows as it is, on the terminal and on a
white page. A short tap on the button goes to what is under it, as if the
Grip were not there: a link opens, and a control works. The Grip shows
nothing for the first 150 ms of a touch. Then the glass comes in and the
button fills with the accent colour. A finger that stays on it for 250 ms,
with less than 20 points of drift, opens the Fan, and the view under the
Grip loses the touch. The phone gives a medium haptic tap, and the button
glows. A finger that moves 20 points before then is a drag. On the Terminal
Screen a sideways drag is the Pane Swipe, as on a Pane that is not the active
one. A page does not scroll from the square. See ADR 0099. The Grip is off
while a Selection is open and while a sheet is open. It stays on while keys
cannot reach the active Pane (see Typing), as after a lost link or a failed
move. Go to, Edge Drawer and Options still work. A Grip action that needs
the keys is dimmed.

VoiceOver reads it as "Grip actions". Its activate opens the Edge Drawer at
once, and the drawer stays open. Each other Grip action that the screen can
run is a custom action. See ADR 0042.
_Avoid_: handle, edge button, tab, line

**Fan**:
The four slots that open round the Grip when the hold ends, while the finger
stays down. They are circles of clear glass, 40 points wide, 100 points from
the button's centre, at 12, 11, 10 and 9 o'clock. A thumb at the right edge
goes up and to the left, so the Fan has no slot below the button or to its
right.

The finger picks a slot by direction. It must be more than 44 points from
the button's centre, and the slot with the nearest angle lights. Below the
horizontal line, or right of vertical by more than half a step (15 degrees),
no slot lights. The lit slot shows its name, and the phone gives a light tick
each time a slot lights. A lift on a lit Grip action runs it. A lift in the
dead centre, on no slot, or on a dimmed slot runs nothing. Each lift closes
the Fan. When Quick actions lights, the Fan closes at once and the Quick
actions grid opens under the finger. When Destinations lights, the Fan closes
at once and the Edge Drawer opens under the finger. A slide down past the drawer's panel closes the
drawer and opens the Fan again, with nothing lit. Destinations does not
light again until the finger points at another slot or goes back to the
dead centre, so the drawer does not open again while the finger moves down.

While the Fan is open, it holds the input, as the Edge Drawer does (see
Keyboard Intent). A Selection or a sheet that opens under the Fan closes it.
_Avoid_: menu, radial menu, pie

**Grip action**:
One slot of the Fan. The slot at 12 o'clock is always Destinations, which
opens the Edge Drawer. Settings chooses the other three, as it chooses the
Key Row quick actions. The catalog is Go to, Compose, Options, Quick actions,
Keyboard, Title Sheet, Home, Split right, Split down, New Window, Zoom
Pane, Paste, Copy Pane text and Chat View. An empty slot stays empty, an
action cannot be in two slots, and the defaults are Go to, Compose and Quick
actions. Options stays in the catalog, and in the Header's ⋯.

A screen that cannot run an action draws its slot dimmed, and the slots do
not move between screens. On the Terminal Screen most of them run from the
Pane catalog, which keeps the Pane actions that left Options (ADR 0070). A
slot or a tile is a shortcut, not a home: Settings can remove it. Compose says "Close composer" while the Composer
is open. Chat View switches the active Pane to its Chat View, says "Terminal
View" while the Chat View shows, and is dimmed for a Pane with no Agent. Options opens the Options table in a sheet, because iOS cannot open
the Header's ⋯ menu from code. Home, with the `house` symbol, goes back to
Home and scrolls to the header of that Host's section. A slot saved as Host
Screen reads as Home (ADR 0078). The Web View runs Go to, Title Sheet and
Home, and dims the rest.
_Avoid_: shortcut, gesture action

**Quick actions**:
The Grip action whose slot opens a grid of four tiles under the finger, as
Destinations opens the Edge Drawer. Each tile is a Grip action, so a Split is
one gesture from the Grip, on the Chat View as well as on the Terminal View.
When the slot lights, the Fan closes at once and the grid opens: two by two
tiles of clear glass, each with a symbol and a name, with its lower right
corner just up and to the left of the finger. The tile under the finger
lights and gives a light tick. A lift on a tile runs it. A lift outside the
grid, on a tile the screen cannot run (it is drawn dimmed), or on a touch the
system took runs nothing. A slide back to the dead centre of the Fan opens the
Fan again, with nothing lit.

Settings chooses the four tiles, row by row from the top left, apart from the
Fan's slots. The catalog is the Grip actions but Quick actions. An empty tile
stays empty, an action cannot be in two tiles, and the defaults are Zoom
Pane and New Window on top, Split down and Split right below. The bottom
right tile is the nearest to the finger. A saved choice stays as it is;
Restore removes it, so the grid follows the defaults. The slot is dimmed, and opens no
grid, when the screen can run none of the tiles. VoiceOver reads each tile the
screen can run as a custom action of the Grip. See ADR 0042.
_Avoid_: Thumb grid (that is the Key Row's), menu, popover

**Edge Drawer**:
The chooser that the Grip's Destinations action opens: a floating panel at the right
in the clear glass of a Quick actions tile, with its dark film, white rim and
white text in both appearances, that lists the Destinations of the place on screen, and nothing of other
Topics or Sessions; Home reaches those. It is the Title Sheet's
second presentation: a pick in it does what the same pick in the Title
Sheet does. Its title is the Topic the Attach holds, or the attached Session
when it holds none. On a Host that declared `topic-windows`, the Topic's Windows are
one list with no header, and each row names its Folder label on its second line.
Otherwise each Session of the Topic is a header and its rows,
which have no fill of their own: its Windows in the Title Sheet's order and
marks, the Panes of the Window on screen under it when it has more than one,
and the Browser Tabs of each Window that are loaded on the phone after its Panes, in a block with a light
fill, each with the `iphone` symbol. Right above its last row, in the
attached Session's card, are up to two other Browser Tabs of the Window on
screen, the Tab the Browser shows first, each with the `globe` symbol. They come from the push, so the drawer reads
nothing from the Host when it opens, and a Host CLI that pushes no Tabs gives
none. Its last row is All tabs, with "N more" when the drawer hides
Tabs: a pick of it closes the drawer and opens the Title Sheet at its
Tabs, where Close and every Tab are. All tabs is no Destination
(ADR 0079). A lit row has the accent as its fill, as a lit tile
has. The row that the screen shows has a tint of the
accent: on the Web View the Tab it shows, on the Terminal Screen the active
Pane, or the Window when the Panes are not listed. One row at most has it,
and a shown Tab that the drawer does not list leaves every row plain
(ADR 0038). The
attached Session's card is last, at the bottom by the Grip, and the list
opens at its end. A lift on a Session's header goes to that Session. A pick
of a Browser Tab of another Window goes to that Window first, so the page is in the
Place of its own Window. A Pane pick from the Web View goes to the Terminal
Screen; the Live Page is hidden, not ended.

While the finger that lit Destinations is down, the row under the finger is
lit, and the drawer is a quick switch: each lift closes it, and a pick goes
on after it closes. A move that fails says so in the log only. A lift on a
row picks the row. A lift anywhere else picks nothing: in the Lift Lane, on
the header or on no row, or outside the panel. Outside the panel nothing
says so: a first-run lesson is to teach that a lift there closes the
drawer. The drawer has no close button and no tap. Only VoiceOver, which has no held finger, opens
it with no hold, and then it stays open for its rows to be activated. The finger cannot scroll the
list, so near the list's top or bottom the list scrolls by itself, faster
as the finger goes nearer the edge. The panel ends at the point where the
finger lit Destinations, so the last row is level with it, and is as tall as
its list, up to the top of the screen. It stays above the keyboard and the
home indicator. It does not move with the finger. With VoiceOver it ends at
the Grip's centre (ADR 0037, ADR 0042).
On a phone it covers 85 % of the width, up to 420 points, over a light scrim. On an iPad it is a
320-point column with no scrim, and the terminal beside it stays live. A Dormant or Empty
Topic has no live Session, so it is not in the drawer: the Title Sheet or
Home opens it.

The trial setting "Hide the Panes picker", off by default, hides every way
into the Panes picker: the Layout Map's tap, the Panes key and Options ›
Panes. So the Grip is the way to a Pane. The Layout Map does not go: it shows
for a moment after each Pane switch, with no tap. The Header title's tap stays
at all times.
Zoom and Split keep their own items in Options. Whether to retire them is
decided after use. See ADR 0036.
_Avoid_: switcher overlay, quick switcher, sidebar

**Destination**:
One place the Edge Drawer goes to: a Pane, a Window, a Session or a Browser
Tab. The All tabs row is no Destination: it opens the Title Sheet (ADR 0079).
_Avoid_: target, location

**Lift Lane**:
The 44-point strip at the right of the Edge Drawer, beside its rows. The
finger lights Destinations straight above the Grip's button, so it starts in
the lane. It is
not drawn: the rows stop short of it, on the bare glass. That finger can
move up and down in it, and a lift there closes the drawer and picks
nothing.
_Avoid_: dead zone, gutter, safe area

**Header**:
The native bar at the top of the Terminal Screen, and of the Web View with
the same title (see Web View). It owns the top safe area,
with Back on the left, the title in the middle and Options on the right. Left
of Options, a Pane where an Agent runs has the view icon: `>_` named "Terminal
View" while the Chat View shows, and a speech bubble named "Chat View" while the
Terminal View shows. A tap switches the view. A Pane with no Agent has no icon. The
bar has no colour of its own. The screen paints the band under it: on the
Terminal Screen the Theme's terminal background, the system background while
the Chat View shows (ADR 0094), or the chrome while the Connection Screen
covers the Surface, and on the Web View the chrome. So
during a Back Swipe the band moves with its screen, and the screen under it
comes in with its own colour.
Back goes to Home and leaves the Attach alive (ADR 0007). The content area starts
below the Header. The title is the Session name over the program that runs in
the active Pane, as tmux's `#{pane_current_command}` names it. For a Session
opened from a Topic, it is the Topic title over one line with the program and
the Session name in the dim tone.
The program follows the Topology. The app reads the Topology again when the
active Window is renamed, when the Title Sheet opens, and after the existing
tmux verbs that request a read. A Window with a fixed name can show the program
of the last read. Opening Options does not start a read. A tap on the title
opens the Title Sheet. The text that tmux prints in red for a failed Pane
command shows as an Event with a ✕, in a mono face. It stays until the user
closes it or the Connection ends. When the same text comes again, the Event
keeps its time, and after the user closes it, the same text does not show
again on that Connection. A different text shows a new Event. The Connection
is fine, but one command failed.
_Avoid_: title bar, toolbar

**Title Sheet**:
The chooser opened by the Header title or its down chevron, on the Terminal
Screen and on the Web View. Each Host has its own enabled lists and their
order. The view of Home does not change them. Windows is the
default. Sessions includes previews and marks the current
Session. Topics can be enabled separately. The first enabled list opens first.
A single enabled list has no tab control. The Title chooser section of
Settings has a row for each Host, which names its lists and opens these
settings. A Session pick uses the Attach's Topic membership rules.

Windows shows the current Session's Windows. With a Topic, it shows the full
title and Topic Note, then each live Session's Windows and Agent marks. On a Host that declared `topic-windows`, the Windows are one list of Topic Windows, each with its Folder label.
The current Session uses its live Topology. While the Terminal Screen or the
Web View shows the Topic, its Host Server pushes the Topic's detail, and the
chooser draws each push. A Topic that is gone, or a failed push, keeps the
last answer, says why and offers Retry. A Window pick switches Session when needed and selects that
Window. Below these rows comes the group **Tabs**: every Browser Tab of the
Window on screen, in the Browser's order, and then those of the other Windows
that are loaded on the phone, each of which names its Window. A row of a loaded
Tab says "on this phone". Its long-press menu has Close, and it has no swipe
action. A row shows the Tab's title, else the title the phone saw last, else the
address (ADR 0107). **Select** in the group's header checks Tabs, and Close at
the bottom closes the checked ones in one step. After a Close, an Event
with Undo brings its Tabs back (ADR 0108).

Topics shows the Host's Topics with the Bench open. A live Topic opens its
chosen Session in the current Attach. A Dormant Topic offers the wake choice.
An Empty Topic opens Add a Session. Closing and reopening the chooser returns
to the first enabled list.
_Avoid_: Windows picker, Windows sheet, Topic sheet

**Browser Tab**:
One page that is open in a Window's Browser on the Host. Close in the long-press
menu of its row in the Title Sheet closes it for every client of the Host (ADR 0106). The Browser and its
Tabs are desktop Muxify's, and the phone reads them from the Host Server's
`browser_tabs` for one Window, named by tmux's id, and pushes them with each
Window of its `snapshot` and `topic` items (ADR 0050); the phone reads
`browser_tabs` only for a Host CLI that pushes none. They are the Tabs desktop
Muxify stored in the Window's tmux options. Each Tab has a URL, a title (empty for a
stored Tab with no title in tmux or Browser History) and whether it is the Tab
that the Browser shows. The phone lists
every Tab that is an http or https page, at any address: a Tailscale address
(a `*.ts.net` name, or an IPv4 address in 100.64.0.0/10), a public site such as
`github.com`, or a Host-only address, such as `localhost`, a name with no dot
or a private IPv4 address. A Host-only Tab loads from the Host (see **Web
View**). A Tab that is not an http or https page, such as `about:blank`, is not
listed. A Window whose Browser has no Tabs, and a Host in Sessions only, list
no Tabs. See ADR 0015 and ADR 0062. ADR 0017's listing rule no longer applies.
_Avoid_: page, link, bookmark, browser tab (in lower case, for the term)

**Web View**:
The screen that a tap on a Browser Tab opens, in the Terminal Screen's place.
It loads the Tab's URL on the phone, so it shows what the address serves and
not the state of the Tab on the Host. A page at a Host-only address (a
host-local or tailnet address) loads from the Host, as the Host's own browser
would see it, with the URL as it is: the Web View of a Host loads every page
through the app's proxy, and the Host's Connection carries a Host-only request
down an SSH channel, where the Host's sshd resolves the name. A public address
loads from the phone. With no live Connection, a Host-only page fails with "the
Host is not connected". Each Host has its own website data, so the cookies of
two Hosts do not mix. This needs iOS 17: before it, a Host-only page fails on
the phone as it did. See ADR 0062. Its title is the Header's for the Topic:
the Topic title over one dim line with 🌐, the page's title and the Session
name. Without a Topic, it is the Session name over the page's title. A tap on
the title opens the Title Sheet. A Window pick there goes to the Terminal
Screen. A Session or Topic pick goes there too, or to the page of its Place
when its Place has a Tab. A Tab pick shows that Tab in the same Web View.
Reload, and a pull down on the page, load the page again. A page that does not
load shows the reason and **Try again**. Back goes to Home, as Back
on the Terminal Screen does, and the Topic Place, or the Session Place for a
Session with no Topic, keeps the Tab, so opening the Topic or the Session again
shows the page again. A cold start whose Last Place has a Tab opens the page
directly. The saved page address decides whether it needs the Host. A public
site shows while the Session reconnects, even if the Host does not answer.
A changed host key still asks for a decision. A Host-only page and its
Session share the two seconds for the Last Place. If the page is still
waiting, Home stays open when the Host answers. The page stands in the
Terminal Screen's place, so the
swipe from the edge shows Home under it. A Window pick in the Title
Sheet is the way to the terminal: it puts the Terminal Screen back and clears
the Tab. The page it shows is a Live Page, so Back, a pick and another Tab
hide the page and do not end it. **Close Page** ends it: the Terminal Screen
takes its place, and the Tab opened again loads a new page. A tap on a link
in a Pane's Terminal View or Chat View opens its page here too, as a Phone Tab
(see ADR 0055 and ADR 0061). The ⋯ menu (**Page Options**), between Reload and
Close Page, has **Copy Link** (the address the page has now, then a Note),
**Share…** and **Open in Safari**, which is off for a Host-only address because
Safari cannot reach the Host's loopback.
_Avoid_: browser (that is the Host's), in-app browser, preview

**Link Menu**:
The menu that a long press on a link in the Chat View opens, with the link as
its title and no preview: **Open** (the Link Rule, as a tap), **Copy Link**,
**Share…** and **Open in Safari**, the items of Page Options, with Open in
Safari off for a Host-only address. A long press on a link does not select; a
selection over a link starts on a word next to it. The Terminal View and the
Approval cards have no Link Menu. See ADR 0100.
_Avoid_: context menu, link preview

**Copy Message**:
An item that the edit menu of a selection in a message adds, right after Copy: it copies the whole Entry text with its Markdown marks, then shows the
Note "Message copied". A cut Entry is read whole first. Next to it, **Select
Text** opens the whole Entry in the Show all sheet, where a selection can cross
blocks. Only a user bubble, an Agent message, a command and its output have
them. See ADR 0101.
_Avoid_: copy all, copy block

**Phone Tab**:
What the phone keeps of a Browser Tab that it loaded: the Tab's id, its Host, owner,
Window id, the link, the last page, the title and the scroll. It is on disk, so it stays after an app
restart. A tap on an http or https link in a Pane's Terminal View or Chat View
makes one, at any address: a link at a
Host-only address, such as `http://localhost:5173`, loads from the Host (see
**Web View**). The page then becomes the last Browser Tab of the Pane's Window, and until
the Host answers, the Phone Tab has no id. A pick of a Browser Tab makes one
too. The same link tapped again in the same Window shows the page as it was
left. A link followed in the page moves the Browser Tab. These end a Phone Tab: a close of
its Browser Tab on any client, a complete Listing that no longer has its Window, and
deleting the Host. On a Host with an older Muxify CLI, the page is the phone's own, and only
Close Page ends it. See ADR 0055, ADR 0056, ADR 0061 and ADR 0107.
_Avoid_: local tab, phone page, link (for the record)

**Live Page**:
The page that the phone loaded for one Phone Tab, of one Topic, or of one
Session with no Topic, and of one Window, on one Host: the same link in two
Windows is two Live Pages. A Live Page is a page
of one Host, and the Host has its own website data and its own proxy, so the
page waits for the Host's proxy before it loads. It stays loaded while the Web View does
not show it, with its form text, its script state and its scroll, so
the Tab opened again by the same owner shows it as the user left it. The same
Tab in another Topic is another Live Page: a Topic never sees what was typed
in another. When another client closes the Tab, the visible page stays until
the user leaves. Open again gives the same page a new Tab. A hidden page
goes at once. Close Page also releases the page. Other causes are a Listing that no longer has
its Topic (the Topic was settled or forgotten), its Session or its Window, and
deleting the Host. A Disconnect
keeps it. Live Pages do not survive an app restart: the Place then loads the
page again at its address and scroll. A Phone Tab does survive it, as a record,
and a tap on its row loads the page. See ADR 0033, ADR 0056, ADR 0062 and ADR 0107.
_Avoid_: tab (that is the Host's), cached page, kept page

**Options**:
The Header's ⋯ menu, on the Terminal and the Chat View. For an Attach with a
Topic, it starts with the Topic's Card menu, under the Topic's title: Mark, Edit
Topic… (and Add a Session… on a Host without `topic-windows`), Bench or Unbench,
and Pin or Unpin. It has no Move… or Forget…: they need
the Board, or are rare. Then come Zoom Pane, and New Window. Zoom Pane is an
action with no tick: it says Unzoom Pane while the Window is zoomed, because a
tick moves every item of the menu in. Where New Window in… shows too, for a
Topic on a `topic-windows` Host, the two are in a Window submenu. Settle… comes
next. It asks first, as the Topic card's Settle… does, and once the Host has
Settled the Topic, it ends the Attach and goes Home. Settings
is last, in its own section, as in Host Options and Page Options. For an Attach
with no Topic, the Session's menu takes the Topic's place, under the Session's
name, once the Host Server's Listing has the Session (ADR 0076). A Board
Session has its card's items that need no Board: Mark, Rename Session… and Move
to Topic…, Bench (none when Pinned) and Pin or Unpin. A Session in No Topic
with no card has Rename Session…, Move to Topic… and Unbench. Then come Zoom
Pane and New Window, and Kill Session… in the place of Settle…. It asks first.
The Grip's Options sheet shows the same items (ADR 0070).
_Avoid_: menu (on its own), actions, overflow

**Accessory Bar**:
The modifier-key row (ctrl, esc, tab, arrows) that `expo-libghostty` draws above
the system keyboard. Supplied by the library, not built by Muxify, and visible
only while the keyboard is up. Muxify turns it off; the Key Row is what stands
in its place.
_Avoid_: Toolbar, key bar

**Key Row**:
Muxify's own strip of keys, docked on top of the software keyboard, or at
the bottom of the Terminal Screen while the keyboard is down: the keys a
phone keyboard does not have, in three sections. At the left, fixed: ⎋ escape, ⌃ control, ⌥ option and ⇥ tab.
In the middle, scrolling sideways: twelve pair keys, each with two symbols:
the *main* symbol large, and the *alternate* symbol small and grey above it. A
tap types the main symbol. A touch dragged down types the alternate one. As
the touch moves down, the main symbol drops out of the key and the alternate
one grows into the centre of the key, in the key and in a bubble over it.
The drag is complete at 14 pt, and the release types the large symbol, then
the key springs back. The pairs fade
at an end while there are more past it. At the right, fixed: the arrow key,
Panes, which opens the Panes picker, ⌘ command, Voice typing, which opens the
Composer and listens, and Keyboard, which shows or hides the system
keyboard. The strip is the same on iPhone and iPad, in the
system keyboard's own light or dark colour, so it reads as the keyboard's top
row. Over a floating or split iPad keyboard it stays at the bottom of the
screen. The arrow key is one key for the four arrows: a
touch sends nothing, a drag of 12 pt sends the arrow it points at, a hold
repeats that arrow until the finger lifts, and moving the finger to another
side changes the arrow. VoiceOver has an action for each arrow. ⌃, ⌥ and ⌘ are *sticky*: armed by a tap,
and spent on the next key from either the row or the system keyboard. The
Surface presses that key with the modifier held, as a hardware keyboard does,
so ⌘ and delete removes the line and ⌥ and an arrow goes one word. See ADR
0003. A chord with ⌘ is first a Keyboard Shortcut, decided as for a
hardware keyboard. While the Composer is open,
or while Typing is not open, the keys are disabled. The strip and key frames stay
fixed during touch. A physical keyboard in use hides the row, and the row
never shows before the first check says no physical keyboard is in use (see
Keyboard Snapshot). GameController can say "connected" after a Bluetooth
keyboard goes, with no notice, so a full software keyboard in the window makes
that word *stale*: iOS shows that keyboard only when no physical keyboard is in
use, and the row comes back with it. It stays until a key is pressed on a
physical keyboard, GameController announces a connection or a change, or iOS
shrinks its keyboard to the bar it shows for a physical one. Hiding the
software keyboard alone does not hide the row. Hiding the row
clears armed modifiers and stops arrow repeat. Options keeps Panes and
Keyboard available. Software keyboard clearance belongs to the Terminal
Screen and remains when the row is hidden.
_Avoid_: Dock (the old name), Key Bar (the old middle), toolbar, tab bar,
bottom bar, modifiers

**Key Row quick action**:
A choice in the Thumb grid above the Key Row. Hold ⌃ or ⌘ to open its grid,
slide to a tile, and lift to run the action. Lift outside a tile to cancel.
A short tap still arms or releases the modifier. VoiceOver offers each
configured action on its modifier key.

Each grid has four positions. Settings lets the user choose and reorder the
actions for each key. The ⌘ grid's default has Split down at the bottom left
and Split right at the bottom right, as the Grip's Quick actions grid has. An empty position stays empty. A tile for a Keyboard
Shortcut shows its current binding.

**Keyboard Shortcut**:
A ⌘ chord that does something in Muxify: ⌘[ goes back as Back in the Header
does, ⌘, opens Settings, ⌘D and ⇧⌘D split the active Pane right and down,
⇧⌘H, ⇧⌘J, ⇧⌘K and ⇧⌘L go to the Pane on that side, ⇧⌘] and ⇧⌘[ go to the next
and previous Pane in the order of the Pane Swipe, ⌘C copies the active Pane's text as Copy Pane text does, ⇧⌘C switches the
active Pane between its Chat View and its Terminal View, and ⌘K clears
the active Pane: the program in it draws its screen again and the Scrollback
goes. tmux finds the Pane on a side, wraps at the edge, and keeps the Zoom.
On Home, ⌘P puts the keys in the Go to field, ⌘N opens New Topic (it asks
for the Host first when more than one is on, ADR 0077) and ⌥⌘T goes to the
other view. In the Terminal and the Web View, ⌘P opens the Go to
sheet. On the Web View, ⌘W leaves the page for the Pane as a Window pick in
the Title Sheet does, and the Live Page stays loaded; ⌘R reloads the page. No
key closes the page. In the Go to list, ⌘↩ is New Session here
for the row.
Settings > Keyboard Shortcuts changes the key of each one. Every one holds ⌘,
because tmux has no ⌘ to give a Pane, and no two share a key.

The List Keys are not Keyboard Shortcuts. They hold no ⌘, and the user cannot
change them: ↑ and ↓ move the row that Return picks, ↩ picks it, Esc closes
the list, and ⌥↩ in Add a Session adds the Session in a new Worktree. They
work only while the list of Go to, or of the second step of New Topic, has the
keys, where no Pane waits for a key. The KeyCommands module takes them by the
same rule as a ⌘ chord.

One rule, in the KeyCommands module, decides what a ⌘ chord is, for a
hardware keyboard and for the Key Row's ⌘ alike: the Keyboard Shortcut with
that chord, if the screen on top handles one. Any other chord goes on to what
has the keys, and in a Pane that is ghostty, so ⌘ and delete removes the line.
The module sees a hardware chord before any view does; see ADR 0022. Only
those the screen on top can do are offered, so a chord nothing handles still
reaches the Pane. ⌘C is not offered while a Selection, the Composer or a sheet
has the keys, so there it is the system's Copy. On the Key Row, ⌘ and then D
on the software keyboard is ⇧⌘D, and an armed ⌃ or ⌥ counts as held. While
the recorder in Settings listens, no Keyboard Shortcut runs.

⌘V is not a Keyboard Shortcut. On both keyboards it is the system's Paste
into the active Pane, which presses nothing after it. iOS asks "Allow Paste"
for ⌘V from the Key Row each time, because the app reads the clipboard by
itself there; a hardware ⌘V and Paste in the menu are the system's own, and
iOS asks nothing for them. Text goes in as it is, and an image goes up to the
Host as the Composer sends an Attachment, with its path pasted. Text goes
through a tmux buffer with bracketed paste, so a program that asked for
bracketed paste gets many lines as one piece and runs none. For text with a
line break into a program that did not ask, the phone asks first, because
that program runs each line as the line arrives.
_Avoid_: hotkey, key binding, Shortcut (on its own)

**Voice Typing**:
Speech that becomes text in the Composer's Draft, on the phone itself, in
Russian, English or Spanish. A tap on the microphone starts it, and ✓ in
the same place ends it. ✕ at the left end of the field throws the recording
away; ＋ and the round button stay, with Send off. The speech goes after the text that is there, and
the words that can still change are grey. It never sends: the user presses Send.
Muxify hears which language it is, and keeps that language from the first word it
shows. *Heard as* above the field writes the same recording again in another one. Typing, Send or another Pane ends it and keeps
the text. The sound is never saved and never leaves the phone. The first tap
offers the download of its files. The microphone in the Key Row, and Dictate as
an action of the Grip, open the Composer and start it (ADR 0118).
_Avoid_: dictation (on its own, that is the one of iOS), speech-to-text, voice input

**Composer**:
The place to prepare a message for a Pane before sending it: multiline text,
images pasted or chosen from Photos, and files chosen from Files. In the
Terminal View it is opened from Compose at the top of the Options menu, which
reads Close composer while it is up. In the Chat View it is docked at the
bottom, always there, and takes the keyboard by the same rule as the Pane's
Surface: when the user wants it up, or a physical keyboard is in use (ADR 0046).
In both views it is a message bar as iOS draws one: a ＋ menu with Photos, Files
and Paste, a field that grows with its text, and in the field the microphone of
Voice Typing and a round button. That button is Send, off while there is nothing
to send, or Stop, so its place is never empty and the microphone never moves. The field grows to ten lines in the Chat View, and to
three in the Terminal View, where the empty field names its Pane: "Message to
Pane %3" (ADR 0095). The Composer never focuses its field itself: after a
Send, a picker or a preview it asks the Terminal Screen's keyboard rule again
(ADR 0057). The first key of a physical keyboard, which comes before any field
has the keys, is held for a second and typed into the field that takes the keys.
From a hardware keyboard, ↩ in the docked field is Send
and ⇧↩ or ⌥↩ makes a new line, as on the desktop; a blank Draft does not send,
and ↩ that confirms an input method's text sends nothing. The on-screen Return
makes a new line, as in Messages, and the round Send sends. In the Terminal View
↩ makes a new line and ⌘↩ is Send. It is one Composer: text started in one view is there in the other. Send
submits the message and leaves the Composer open for the next one; closing it
keeps the Draft. In the Chat View, Send is off while an Approval is open, with
"Answer the Approval first", and the Draft stays. When the Status says
`blocked` and no Approval card came in 2 s, the line is "The Approval is in the
terminal · Answer in Terminal", and a tap on it shows the Terminal View. Send
stays off: the Agent's dialog waits in the terminal (ADR 0047). While the
Agent's Chat Adapter cannot run, Send is off with the reason that the Host
gives, and the Draft stays. While the docked field holds no text and no
Attachment, the round button is Stop when the Agent's turn can be stopped (see
Stop), and Send once the field has something to send.
_Avoid_: terminal input (which sends keystrokes immediately)

**Stop**:
The round button of the docked Composer that ends the Agent's running turn. A
tap sends Esc into the Pane through its Lane, as every key goes (ADR 0054), and
the button shows "Stopping…", off, until the feed shows the end: the Status
leaves `working`, or the Transcript gets an Entry with `meta` `interrupt`
(Claude Code, whose Status stays `working` after Esc). In the second case Stop
stays away until a new turn starts. It is on offer only while the Status is
`working`, no Approval is open, the Chat Adapter runs, and the Agent has no
`say` verb of its own. OpenCode takes two Esc, so its one Stop sends two.
_Avoid_: Cancel (which is the upload's button), Interrupt (the Key Row's Quick Action, a Ctrl-C)

**Draft**:
One Pane's unsent text and Attachments, known by the Host and the Pane id. Follows
that Pane across navigation, reconnects and the end of its Attach: a Session on
another Host, or a Disconnect, and back (ADR 0109). Switching Panes changes which Draft is
shown. A sent message stays in the Draft until tmux confirms it on the Pane;
a held or discarded message stays, with the reason. A failed upload keeps it.
Drafts do not survive an app restart.

**Say**:
A Host request that gives the text typed in the Chat View to an Agent through
its Chat Adapter, as the user's turn, in place of a paste into its Pane. The
Composer sends one when the conversation's `head` has `say` in its `verbs`;
with no `verbs`, as from an old Host, it pastes. A Say is a Change of the say
Lane in the Host's Outbox, with a Request id that the Composer keeps in the
message. The text is in the bubble from Send; it goes back to the input when the
Host refuses it, and stays in a held bubble when the Host did not answer.
_Avoid_: send (when you mean this route), paste

**Handoff**:
The move of a message's text from the input to its bubble to the Transcript
(`src/composer/handoff.ts`). The text is a field of one variant only, `draft`,
`pending`, `held` or `in-transcript`, so it is never in two places.
_Avoid_: draft copy

**Pending Message**:
A message that the docked Composer sent to the Pane's Agent, which the
Agent's Transcript does not have yet. The Chat View draws it after the Entries,
as a dimmed user bubble with one line under it: "Sending…" while the message
uploads, is in the Lane or waits for the Host's answer to a Say, then
"Sent · waiting for <Agent>", with the name that the Pane gave for an Agent
that is not built in, such as "membr". When the Host answers a Say with the
index of the user Entry that the text became, the Entry with that index takes
its place. Else the first user Entry that opens a turn after the send began
takes the place of the oldest such Pending Message of the Pane; the texts are
not compared. A send that fails goes back
to the Draft with its text; one that the user takes from the Lane has no bubble.
A Say with no answer is held: its bubble says "Not sent", and offers Send, Edit and Discard. A Pending
Message goes when the conversation changes or no Agent runs in the Pane. The
Composer keeps them in memory for the life of the Attach, with no timeout
(ADR 0048).
_Avoid_: optimistic message, echo, unsent message

**Attachment**:
An image or file included in a Draft. Can be previewed when it is an image,
removed, or retried when preparation fails. Send copies it to the Host and
includes its remote path in the message delivered to the Pane.

**Inline Notice**:
A message in space that the screen already uses, such as the second line of
a Session title, the right side of a list header or a Save button. The control
keeps its size while its words and colour change. Amber means work or a
delay, red means a failure or a decision, and blue gives a fact. In a title,
on Home and on the Terminal and Thread Screens, it is a coloured pill.

**Banner**:
A card above the content. The content keeps its position and takes touches.
The first half second of a new Banner lets an earlier tap reach the row
under it. An Event takes priority over a Note. The latest of a kind wins.
See ADR 0060 and ADR 0071.
_Avoid_: toast, notification, snackbar

**Screen Notice**:
An Event or Note for a result that has no visible control to report it.
For example, the user left a form before the Host refused its change.
A Pointer leads to content outside the view and has its own place.

**Must-answer**:
The changed host key question. It stays above the bottom controls until the
user reviews the fingerprint and accepts the key or goes Home. The Attach
refuses input to a Pane. The user can read and scroll the kept text.

**Event**:
A result that needs the user's attention after the action has left the screen.
For example, a Host can refuse a change after the form closes. The Banner stays
until the user closes it with ✕, a swipe up or an action that closes it, or
until a newer Event of the same source replaces it. Never on a timer. The
content under it works.
_Avoid_: toast, error alert

**Note**:
A Screen Notice that reports a done thing, such as "Pane text copied": a Banner
with no controls that goes after 4 s or on a swipe up. The content under it
works.
_Avoid_: toast, snackbar

**Pointer**:
A Screen Notice that points to content out of view, such as "↓ 3 new",
"Approval waiting ↓" or "40 lines back". It is a Pill at the bottom, not a
Banner, and is not part of the pick of one Banner. A tap goes to the content.
_Avoid_: new-messages banner

**Pill**:
The form of a Pointer: a small round-ended button at the bottom of the content,
above the Composer or the Key Row.
_Avoid_: chip, badge, toast

**Typing**:
Whether keys reach the active Pane now. Open, waiting (connecting,
reconnecting, restoring, a Session switch, or a changed Host key that the user
has not accepted), or stopped (a disconnect reason, or closed on purpose). The
Attach decides it and publishes it. The cursor, the keyboard, the Key Row, the
trackpad and the Cover read only it. A cursor shows only while Typing is open,
in the active Pane, after Muxify has painted that Pane, and where the program
in it shows one. The keyboard goes down when Typing stops and comes back when
it opens, if the Keyboard Intent is up. A Pane's first paint is not part of
Typing: before it, the Connection is up and tmux takes keys.
While the Link Watch tries a lost link (waiting for reconnecting or restoring), the keys still go: they wait in the
Pane's key Lane and reach the Pane when a try works (`keyFlow`, R10). A Split or New Window can wait for 30 s from the tap.
_Avoid_: connected (which is one phase of the Attach), input enabled, ready

**Keyboard Intent**:
Whether the user wants the system keyboard up: `up` or `down`, or `onOpen` for
the time after a Session opened and before the first answer of its active
Pane's feed. `onOpen` plans as `down`. A new Agent with an empty conversation
settles it `up` (the user will write), and an Agent with a conversation, no
Agent, or no Host Server settles it `down` (ADR 0057). The Attach holds
it, so it stays through a split, a Pane change, a Composer, a sheet, and a trip
to Home and back. Only a user act changes it: the Keyboard key, a tap
on the Pane, a tap on the docked Composer that raises the keyboard, a dismiss of
it (the hide key, a drag down, a tap on the Chat View's list), Compose in the Chat View, a physical keyboard that stops being in use (the Attach does this
once, while Typing is open and a Terminal Screen is in focus: the Attach cannot
see a Composer or a sheet; and only for a keyboard that a key press
confirmed, not one that only iOS reported), and a Pane that the phone makes (a split, a New Window, a Session made on the
phone), which sets it `up` when tmux has made the Pane. A new Attach, and a
switch of Session in the same Attach, start `onOpen`, unless the phone made the
Pane it opens on. Back, a return from the background, a reconnect, a switch of
view and a change of Pane are not opens: they keep the Intent. One rule turns the intent
into the keyboard: only the active Pane's Surface holds it, and only while
Typing is open. A physical keyboard in use always wants the active Pane. The Composer,
a Selection, a sheet, the Edge Drawer, and another screen hold input
themselves, and the rule touches nothing while they do. In the Chat View the
docked Composer is the active Pane's input, so the same rule gives the keyboard
to it instead of the Surface: a physical keyboard types into it, and the
software keyboard comes up in it while the intent is `up`. The app's own focus
and blur of the Composer (the lock during a Send, focus after a Send or a
picker) never change the intent. Only the plan moves the keyboard: a Surface
by its `keyboard` prop, and the Composer's field by the plan's effect in the
Terminal Screen. Everything else sets the intent or asks the plan again (ADR
0057). A key from any other
Surface goes to the active Pane. See ADR 0039 and ADR 0046.
_Avoid_: keyboard state, keyboard visible (the system's own fact, which the Keyboard Snapshot holds)

**Keyboard Snapshot**:
What iOS says about the keyboard, held by one native module and mirrored in JS:
whether a physical keyboard is in use (`unknown` before the first check, then
`inUse` or `absent`) and where the software keyboard shows in the app's window,
or that none does. A keyboard that hides is reported below the screen, so a
hide is none. A physical keyboard is *in use* when GameController says it is
connected and no full software keyboard in the window has made that stale.
One pure rule, `keyboardPlan`, turns the snapshot, the Keyboard Intent and the
open screens into every decision about the keyboard: the Key Row, the shortcut
bar, the Surface that holds the keyboard and the room the Window leaves. The
Log has a line for each snapshot, with the event that changed it. See ADR 0043.
In an e2e run, a Debug build takes GameController's answer from the sandbox
("no keyboard", what UIKit on the simulator says), except in a
`seam:ios-keyboard` suite. See ADR 0065.
_Avoid_: presence, keyboard frame

**Cover**:
The state of a Session before the first paint or while Typing is unavailable.
Before the first paint the Connection Screen shows the moving M and the
stage of a long wait. After the first paint the Pane keeps its text and
position. The title shows progress or the next action. When a Session
ends, Choose a Session replaces the Key Row or an empty Composer.
An Empty Topic opens Add a Session. Otherwise the Title Sheet lists
the Host's Sessions. A changed host key requires a separate decision.
_Avoid_: overlay, loading screen, error screen, Reconnect Screen (the old name)

**Change**:
One thing that alters the Host: keys into a Pane, a tmux verb (a split or a New Window), a Host Write, and later a
Say. It waits in the Outbox until the Host confirms it. A read only asks and is not a Change, so it never enters the
Outbox. Each kind has an idempotency key (Seq for keys, Op for verbs, Request id for Host Writes) and a rule after a
break. See ADR 0098.
_Avoid_: command (a command is one case of a Host Write), job, task

**Outbox Entry**:
One Change in the Outbox, with its state: waiting, sent, confirmed, refused, in doubt, held or dropped. Not an Entry
of a conversation (which the Chat View shows).
_Avoid_: item, pending change

**Target**:
The one Pane, Session or write target that a Change acts on: a Pane for keys, a Session for a verb, what a Host Write
acts on (a Topic, a Session, a Window, a Board Session) for a write. Each Target has one Lane. A Pending Action has the
same Target: it stops that Target and nothing else.
_Avoid_: destination (an Attach has a destination), recipient

**Pending Action**:
What the screen shows of one ask, from the tap until its end. It stops its Target and nothing else. It is pending, then
it ends in one of three ways: done, failed or unsure. A Pending Action of a Change is the view of its Outbox Entry, and
one of a read is a Host Read. A tap starts it with a Placeholder, so the screen changes in the frame of the tap. Its
policy says what a second tap does while the first is pending: `one-at-a-time` turns it away, `newest-wins` replaces it.
A sheet gives its Pending Action to SheetWrite, which holds the lock that the write puts on the sheet (a lint rule fails
a sheet that sets it itself). See ADR 0098.
_Avoid_: busy flag, loading state, spinner state

**Placeholder**:
What the screen shows until the Host answers a Pending Action, such as a row that says "Renaming" or the applied state
of a pick. A start without one does not run. A Split or New Window shows a Placeholder Pane or Placeholder Window in the
frame of the tap, in the place that the new Pane takes: the right or lower half of the old Pane, or the whole Window
when Zoom is on or the Window is new. With Zoom on, a new Pane slides in over the old one, from the right for Split right
and from below for Split down. It has the loading animation of a Session switch, and the keys typed meanwhile,
dimmed. You can swipe right from a loading Pane to the Pane that was split, and left to the loading Pane again. The keys
go to the Pane in front. A Pane that you went back to stays in front when tmux makes the new one, and a refusal is then
an Event. Tmux's answer replaces it with the real Pane or Window. A refusal puts its reason there until Close.
_Avoid_: skeleton, optimistic update

**Outbox**:
Every Change on its way to the Host, kept until the Host confirms it or the user has seen what became of it. One per
Host, which lives as long as the app. It outlives each Connection, so it can check which Batches arrived
before it sends more input. Every write to a Pane's input goes through it: typed keys, Key Row keys, a paste, a Composer Send and a clear. So
do a split, a New Window and each Host Write. The Lanes of an Attach (the keys and the verbs) close with the Attach, and
the Outbox discards what they still held with a count in the Log. An edit of a Window's Browser Tabs waits until the
Host answers it, however long that takes, and the Title Sheet says how many wait. Only the Outbox calls the Host door's `write` (a lint
rule). Changes do not survive an app restart. See ADRs 0019, 0021, 0022, 0023, 0098, 0104 and 0106.
_Avoid_: queue, buffer, pending input

**Lane**:
The Outbox's line of Changes for one Target, in the order put, with the rule that the kind of Change follows after a
break. A key Lane also keeps what tmux last said about the Pane. The keys of a Lane go one Batch at a time. Lanes never
wait for each other.

**Batch**:
One key, one run of typed text, one paste, one Composer Send (its paste and
its Enter together) or one clear, written to tmux under a number (its Seq).
The Outbox has one count of Seqs, which only grows. The Pane keeps the highest
Seq it took, so the Outbox can ask if a Batch arrived, and tmux refuses a Batch
that arrives twice.
_Avoid_: packet, message (which is the Composer's)

**Dropped input**:
Keys and plain pastes that the Outbox cannot safely send after a break.
For example, if Enter waits behind the text of a command, the Outbox drops
both. The notice gives the number of keys and says if a paste was lost.
It has no input text and no Send button.

**Held Composer message**:
A Composer Send that the Outbox cannot confirm or send again on its own.
The user can send it, edit it in the Composer or discard it. New keys go
to the Pane while the message waits. If the Pane is gone, the Composer
keeps the message in its Draft.

**Verb guard**:
The verb Lane of the Outbox: what makes a split or a New Window happen one time across a break. Each verb
gets a number from one count that only grows (its Op), and the Session keeps
the highest Op it took. tmux runs a verb only while the Session's Op is below
the verb's. One verb with no answer is kept through a break and sent again only
when the Session does not have its Op and less than 30 s passed since the tap.
An unsent tap expires at 30 s. A sent tap still checks the Op on reconnect.
The Session also keeps the Pane that the
Op made, so the guard ends every verb as made (with that Pane), refused, or
dropped, also after a break. Keys typed between the tap and that end are kept
in a make hold, one for each tap in the order tapped, while the loading Pane is
in front. They go to the new Pane
when the verb is made, and are held on the old Pane when it is not. See ADR 0023,
ADR 0039 and ADR 0098.
_Avoid_: retry (for a receipt check)

**Agent**:
A coding-agent program running in a Pane that names itself to Muxify through
its Extension: Claude Code, Codex, OpenCode, Pi, or any other, such as Membr,
which brings its own Chat Adapter on the Host. The `agents` list on each
Window of the Host Server's snapshot names the Panes where one runs, with
its Agent Phase, and the feed's `head` says it again once the feed answers.
Its own conversation is a "conversation", never a Session.
_Avoid_: bot, assistant, agent session

**Agent Start**:
An Agent whose process runs in a Pane and that has not reported yet through its
Extension. The Host sees it from the Pane's process, so the Pane opens in the
Chat View before the Agent reports. The Chat View says "Starting <Agent>…" with
Send off. After 15 s from the Host's `since` it adds that the Agent can be
waiting for an answer in its terminal, and offers "Show terminal". The view
keeps waiting: the start can still end. A Host older than the `agents` key says
nothing of a start, and the phone then learns it from the `head`, whose
`starting` is true.
_Avoid_: booting, launching

**Agent Phase**:
The Host's one answer for a Pane, in the desktop's words: none, `starting` (an
Agent Start) or `running`. A running Agent has a conversation, or a Codex that
waits for its first prompt has none: that Pane shows an empty chat with Send
on. The snapshot sends the phase of each Pane that has an Agent, so the phone
picks the view for every Session, in a Topic or not, with no wait. When the
phase goes back to none, the Terminal View shows. See ADR 0045.
_Avoid_: agent state (Status is what an Agent does in a turn)

**Status**:
What an Agent is doing: working (a turn is running), blocked (waiting for the
user to answer an Approval), done (the last turn ended) or failed (the last turn
ended with an error). An Agent that has not run a turn yet has no Status. The
Chat View's last row says it with its mark and the time since it changed, for
example "working · 2 min", and says "No turn yet" for no Status.
_Avoid_: state, idle

**Extension**:
The file or plugin folder installed into an Agent's own plugin or hook system
that reports the Agent and its Status to Muxify.
_Avoid_: integration, hook (when you mean the whole file), plugin (when you mean ours)

**Transcript**:
The file in which an Agent's own CLI stores one conversation. Muxify reads it
and never writes it.
_Avoid_: log, history, session file

**Entry**:
One message, tool call or tool result in an Agent's conversation, with an index
that never changes. A turn holds many Entries. A tool call and its result, which
share a call id, are one row in the Chat View. An Entry that the Host marks
`compact_summary` or `interrupt` draws as a Marker line and not as a bubble.
The roles are `user`, `assistant`, `tool_call`, `tool_result`, and the Harness
Entry roles `command`, `command_output` and `notice`.
_Avoid_: line, record, event, turn, message (when you mean the Entry)

**Harness Entry**:
An Entry that Claude Code writes and no person typed: a slash command or a `!`
shell command (`command`, which opens a turn), what it printed
(`command_output`, which does not), or a finished background task (`notice`,
which does not, with a `notice` object of `status`, `summary`, `task_id`,
`tool_uses` and `duration_ms`). The Host decides the role from the record's leading tag, and the
apps only draw it. A command is a monospace user bubble; its output is dim
text under it, closed after three lines, and no row when it is empty.
_Avoid_: system message, XML bubble

**Notice**:
The Chat View's one line for a finished background task: a mark for its status,
its summary, and "33 tools · 9 min" when the usage is known. A tap opens the
task's result. Its `task_id` is the id of the thread whose task ended: that
thread's row shows the usage when the Host's list says that it does not run.
_Avoid_: notification (that is the Host's word for the record)

**Sub-agent list**:
The Host's list of every sub-agent of a Pane's conversation, at every depth: for
each, its thread id, its parent sub-agent (none for a sub-agent of the Pane's
Agent), its title, its name, whether it runs, the tools it used and, when one
runs, the tool in use with its call's summary. The Conversation Feed of the Pane
sends the whole list as a `subagents` item each time it changes, and the last
one wins. Only the Host decides which sub-agents run. A thread row that runs
says what it does as a Tool group does: "Used 12 tools, now using Bash · make
test".
_Avoid_: thread activity

**Active sub-agent**:
A sub-agent that the Sub-agent list says runs. The Status row counts them at
every depth ("working · 2 min · 3 sub-agents active", nothing at 0, nothing with
no list) and, with any, is a button that opens a sheet of them, each one under its
parent: name, title and what each does now. A parent that does not run shows,
dimmed, over a running one. A tap on one opens its Thread Screen.
_Avoid_: running agent, child

**Tool group**:
One row of the Chat View for a run of two or more tool rows with no other row
between them. It reads "Used 5 tools, now using Bash" while the last tool has no
result, and "Used 5 tools" with the tools' names ("Read ×3 · Grep · Edit") when
all are done. A tap opens the member tool rows, indented, each of which opens on
its own. A thread row ends a run. The open state is kept for each group.
_Avoid_: batch, tool stack

**Chat List**:
The native list that draws the Chat View's rows and keeps the Anchor Row
still: one `UICollectionView` with its own layout. It is the only list of the
Chat View. See ADRs 0072 and 0073.
_Avoid_: engine, renderer, backend, FlatList

**Anchor Row**:
The row that the Chat List keeps at the same place on the screen while
rows change: the first row whose bottom is below the top of the view. A row
above it that comes, grows or shrinks moves the offset by the same height, in
the same layout pass. A Chat View's saved place is its Anchor Row's key and the
points from its top. See ADR 0072.
_Avoid_: pinned row, sticky row

**Bottom Slot**:
The React Native views that the Chat List places after its last row: the
Approval cards, the Status row, Starting and "Nothing said yet". A change of
its height moves no row above it. See ADR 0072.
_Avoid_: footer, header

**Row Contract**:
The rows that JS sends to the Chat List and the events it sends back,
the same in TypeScript and Swift. Each row has a key and a `rev`, and JS sends
the content only of a row that the Chat List does not have. A row's
content has every word already made, so the row rules stay in JS. See ADR 0072.
_Avoid_: bridge format, schema

**Conversation Feed**:
The Host Server's live stream of one Agent conversation: its Entries after an
index the app names, its Markers, its Status, and its open Approvals. The phone
follows one for the active Pane while the Terminal Screen has focus, and holds
what it received in memory only, never in the Log or on disk. It asks for what
comes after the last Entry it holds. A Host Server with no `conversation`
capability has no feed, and every Pane shows its Terminal View.
_Avoid_: transcript stream, chat subscription

**Terminal View**:
A Pane shown as its terminal, as Muxify has always shown it. Every Pane has a
Terminal View; a Pane where an Agent runs also has a Chat View.
_Avoid_: raw view, terminal mode

**Chat View**:
A Pane where an Agent runs, shown as a native chat of the Agent's
conversation, in the place of the Surfaces, with the Composer docked under it. It shows the active Pane alone and
fills the area as Zoom does. The newest row is at the bottom, and the view stays
there while the user is. Off the end, a round ↓ button in the glass of Jump to
latest, centred over the Composer, takes the user back; when rows come while the
user is up, it grows into "↓ N new". A status-bar tap does not scroll it to the
top. User text is a bubble,
assistant text is markdown, each tool call with its result is one closed row
with the tool name, a one-line summary and the result size (a run of two or
more such rows folds into one Tool group row), a command is a monospace user
bubble with its output under it, a Notice is one line, and a Marker is a
thin line ("context compacted", "resumed", "aborted", "API error"). The last row
is the Status.

On iOS, a long press or double tap on Entry text selects a word in place.
The system handles change the range, and Copy in the system menu copies it.
Each range stays in one block of text. A tap outside the range clears it.
A tap on a link in Entry text opens the page as a Phone Tab of the Pane's
Window (ADR 0061): a markdown link in Agent text and in an Approval Card, and
a bare http or https URL in any Entry text, such as a user bubble, a command's
output or a tool result. A link with another scheme, such as `mailto:`, goes to
iOS. A long press still selects.

The Host sends the last 200 Entries when the Chat View opens. A scroll to the
oldest row asks the Host for the 200 before it. The title says "Loading earlier…"
when that takes more than half a second, and "Read failed · Try again" when it fails,
and the rows on screen do not move when they come. The Host cuts each Entry at
4 KiB. A cut user or Agent message comes whole a moment later: the feed reads
it whole (ADR 0053). A tool call or result that the Host cut, and a message
over 256 KiB, ends with "Show all · <size>": a tap opens a sheet that reads the
whole text, with Copy. A text over 8 MiB stays cut there, and the sheet says to open the
Terminal View for the rest. A tool call that started a sub-agent is a thread
row, "Agent · Explore · 38 tool calls ›", and a tap opens the Thread Screen.
A call that started several sub-agents has one thread row for each.

While the Agent's Chat Adapter cannot run, the chat stays on screen and the title
says "Chat stopped · Review". Review opens a sheet with the Host's reason, with
"Restarting…" while the Host waits to start the Adapter again, and the way out:
Show Terminal, or Back on the Thread Screen. Send is off with the reason.

A Pane opens in the Chat View when an Agent runs in it, and in the Terminal View
when none does. The user's switch is kept per Pane in memory for the process
(ADR 0045). Until the Host's first answer for a Pane says whether an Agent
runs there, the Pane shows neither view, so an Agent's Pane never shows its
terminal first. After one second with no answer, the Terminal View shows. The Header icon, the Options toggle, the Grip action and ⇧⌘C switch
the view. The user types to the Agent in the docked Composer, which sends
through the Outbox as every Composer Send does (ADR 0046), or as a Say when
the Agent's Chat Adapter takes it. While the Agent works, the round button of the
empty field is Stop, which sends Esc into the Pane. The sent text shows
at once as a Pending Message, and as a user bubble when the Agent writes it to
its Transcript (ADR 0048). No Surface holds the
keyboard and the Key Row hides; the docked Composer takes the
keyboard when the Keyboard Intent is `up`, and a hardware key without ⌘ types
into it. The switch between the views keeps the keyboard and moves it between
the Pane and the Composer (ADR 0046). A horizontal drag is the
Pane Swipe, with the Surface's thresholds. The Surfaces and the attach stay
mounted under it, so the switch back is at once. The Cover draws over it as over
the Surfaces.
_Avoid_: Read Mode, conversation mode, chat mode

**Approval card**:
A card at the bottom of the Chat View, over the Status row, for each Approval
the Agent waits on: a tool to run, a question, or a plan. It shows the kind,
the title the Host gives, the body (the command, or the plan as markdown in a
box of at most 40% of the screen that scrolls inside), and one button per
option the Host sends, in its order, with no code per Agent. The phone shows
cards only while the Chat View shows the Pane: in the Terminal View, the
Agent's own dialog asks, or the Approval bar shows. When one comes, the Chat View scrolls to it if the
user is at the bottom; scrolled up, a pill "Approval waiting ↓" shows, and
VoiceOver says "Approval waiting" and its title once. An Approval of a kind the phone does
not know is read-only, with "Answer in Terminal".

While the Chat View watches, a Codex Approval holds the Codex terminal: it shows
"Running hooks" and no dialog. Its card says "The terminal waits for this
answer". A Codex question has no answer through a hook, so its card is
read-only: the question and its choices as text, and "Answer in Terminal" only.

An answer goes to the Host as a Host Write with a Request id, so the
Connections send it again with the same id after a break. The tapped option
spins, and the others are off until the answer ends. Its answers:

- **Allow once**, **Deny…** and the plan's **Change the plan…**: one tap. An
  option that takes text opens the Answer sheet first.
- **Always allow…**: a second tap within 4 s, as "Tap again: Always allow".
  Under the options, the card lists what it changes, such as "Allow edits
  without asking for this session".
- **Questions**: each option shows its description under its label. One
  question that takes one answer is answered by the tap. Several questions, or
  one that takes several, wait for "Send answers". "Other…" shows only when
  the question takes a typed answer, and opens the Answer sheet. A question
  that takes several can have picks and a typed answer together.
- **… in Terminal**: sends the answer and then shows the Terminal View, where
  the Agent's dialog is. A card that stays open after it, as a Codex question
  does until the terminal answers, says "The terminal has this Approval now.
  Answer it there.", and its "Answer in Terminal" only shows the Terminal View
  again.

When the user answers in the terminal first, the card goes. A refusal of an
Approval that already closed is not a failure: the card says "Answered in the
terminal" or "Answered in the Chat View" and goes. When Esc in the terminal
ends the turn, the Host closes the Approval `by: interrupt`: the card goes, and
the chat shows the "aborted" marker. See ADR 0047.
_Avoid_: permission prompt, dialog (the Agent's own, in the terminal), modal

**Approval bar**:
One line over the top of the Terminal View, "Approval open in the Chat View ·
Answer here". It is solid, in the app's row colour, not the Banner's glass, so
no terminal text shows through it; the label ends in "…" before it wraps, and
"Answer here" always shows in full. It lies over the terminal's top rows and
does not change the Pane's size. It shows while the Terminal View shows a
Pane whose open Approval a Chat View holds (`terminal: blocked`), on this phone
or on another client such as the Mac, so the Agent's terminal shows no dialog.
"Answer here" gives the Approval back to the terminal, which then shows the
dialog; the bar spins until the Host closes the Approval. The Terminal View
does not watch the conversation, so a switch to it from the Chat View gives
the Approval back by itself, and no bar shows for it.
_Avoid_: approval banner, held banner

**Answer sheet**:
The sheet of an answer that takes text: one field and the option's word as
Send, such as "Deny". It is not the Composer: its text goes to the Approval's
hook, never into the Pane, the Draft or the Log. While it is open, a hardware
keyboard types into it. Send is off while a required text is empty.
_Avoid_: reply box, text prompt

**Thread Screen**:
A pushed screen with a sub-agent's own conversation in a Chat View, opened from
its thread row. It follows the sub-agent's conversation by its id, not a Pane,
and only reads: it has no Composer, no Status row and no view icon. Its Header
has the sub-agent's name, as its thread row names it, and the Pane in the dim
line. The sub-agent's Approvals show on its Pane. The left edge goes back to the
Chat View at the place it had. A web link in it opens a Phone Tab of the
Pane's Window, with Back to Home, as in the Chat View.
_Avoid_: sub-agent view, thread view

### Diagnosing

**Log**:
Muxify's own record of what it decided. The app keeps recent entries in memory
and saves bounded files for the last five launches. Settings > Logs shows the
current launch, previous launches, and iOS diagnostic reports when iOS supplies
them. A saved launch does not prove a crash. A force quit or system stop can
leave the same record. Copy log carries a selected report to the clipboard.
It includes the state of the Attach that is alive when the user copies it.
With the Setting Scroll logging on, which it is not by default, the Log also
holds lines tagged `scroll`: the positions and row keys of the Chat View and the
Scrollback that explain a jump, never any text. They fill the Log, so the user
turns them on only while chasing a jump.

The Log records decisions about Surfaces, Topology, sizing and Connections.
It excludes keystrokes, Pane content and credentials. JavaScript error reports
include a bounded message, stack and component stack. The original React Native
error handler still runs. A native crash can leave only the events recorded
before it. MetricKit supplies separate native diagnostic reports when available.
Reports stay on the phone until the user copies them. See ADR 0010.
_Avoid_: console (which nobody holding the phone can see), trace, telemetry
(nothing is sent anywhere), debug output
