# tmux reads the bound keys of the phone

ADR 0006 sends every key to the program in a Pane, with `send-keys -t`. tmux
then never looks at its key tables, so the prefix does nothing and no binding
of the user works. This changes that one point of ADR 0006. The rest stays: one
control Client per Attach, and no Session option is set.

## Decision

The app reads the key tables of the Host (`list-keys`, and the options that say
how keys are read) and follows each typed key through them, with the same Swift
code as desktop Muxify.

- A key that no table binds goes to the program as before.
- A prefix waits in the app. With the key that ends the sequence it goes to
  tmux as one Batch of `send-keys -K`, and tmux runs the binding.
- The keys typed while a binding runs wait for its end, and then go to the Pane
  that tmux made active.
- A binding is never sent again after a break. It can close a Pane.

`send-keys -K` came with tmux 3.4. On an older tmux every key goes to the
program, as before.

## Alternatives

- **Map the prefix to actions of the app.** It gives the default bindings only,
  not those in the user's `tmux.conf`.
- **Send each key with `-K` at once.** A key of another Client, or a break, can
  come between the prefix and its key. Before tmux 3.8 such a key also arrives
  after later keys that were sent by name.

## Limits

A control Client has no terminal, so tmux has nowhere to draw copy mode, a
menu, a list or a prompt. The app says so, and the next part of this work shows
them in a second Client. The feature is behind the setting "tmux key bindings",
off by default, until that is done.
