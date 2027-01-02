# A Temporary Client draws the screens of tmux

A control Client has no terminal, so tmux has nowhere to draw copy mode, a
menu, a list, a prompt or a popup for it. ADR 0116 left these out. Desktop
Muxify shows them in a second Client, and the phone now does the same.

## Decision

When a key binding opens such a screen, or a mode such as copy mode covers the
active Pane, the Attach opens a **Temporary Client**: `tmux attach-session` on
a channel with a PTY, over the same SSH Connection. The app draws it over the
Panes and ends it when the screen is gone.

- It attaches with `ignore-size`, so the Window keeps its size. It sets no
  Session option. ADR 0006 asked for no PTY because the one Client of that time
  had to change the Session to look right. This one does not.
- The Panes stay in sight until tmux drew its text, so nothing blinks.
- It has the rows of the status line too, and the app keeps these out of sight.
  tmux draws its prompts there, and then leaves the cursor in that row. So the
  app slides the picture until the row of the cursor is in sight, as it does
  for the keyboard.
- It takes no touch and no keyboard. The Surface of the active Pane keeps both.
  A drag scrolls the mode.

### Where the keys go

- **A mode or a popup** gets its keys through the terminal of the Temporary
  Client. tmux 3.8 runs a binding from `send-keys -K -c` as the Client that
  sent it. The search of copy mode asks a question, a control Client cannot
  show it, and the Control Connection then waits forever. After the mode ended,
  the Client stays for one second, so a key on its way reaches the program.
- **A menu or a prompt** gets its keys with `send-keys -K -c`, one at a time.
  The answer says when no screen took the key, and it then goes to the program.

### What a mode copies

tmux sends the copied text to the terminal of a Client (OSC 52), unless the
Host has `set-clipboard off`. The app reads it from the output of the Temporary
Client and puts it on the clipboard of the device. It reads none from the
Panes: a program there would otherwise write to the clipboard with no key
from the user.

After a break the phone asks tmux again, and shows a mode that is still there.
Keys for a screen are never sent again.

## Alternatives

- **Draw copy mode in the app.** It would not have the user's own bindings, and
  menus, lists and prompts would each need the same work.
- **Turn the status line off in the Session**, as desktop Muxify does. Another
  Client of the Session loses it too.

## Limits

- A script that opens a popup is not seen, only a binding that does.
- The feature is behind the setting "tmux key bindings", off by default.
