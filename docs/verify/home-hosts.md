# Home, Hosts and Settings

Home lists the saved Hosts. The user adds and orders Hosts, opens a Connection to one, and sees one Host Problem when a Host cannot be reached. Settings holds Reconnect on start and the Logs, which the user copies to send. Under it is the Host Server link and the phone's Host CLI install.

Suites: `hosts` `host-problem` `link-faults` `test-a-problem` `reconnect-on-start` `connect-log` `jest:host-server` `jest:host-server-contract` `jest:host-cli` `changed-host-key`

## Sub-features

- `hosts` opens the Hosts page from Settings, changes the Host order with a real drag after Edit, turns a Host off with Turn Off in its row's menu and on with the On switch of its Host form and Save, offers Copy log, and deletes a Host after the Alert (`hosts`).
- `host-problem` shows one Host Problem per fault, once per screen, with one Try again (`host-problem`).
- `link-faults` drops the live Connection from the Debug sandbox and checks the new control client and the same Session and Pane after recovery.
- `changed-host-key` changes the key of the sandbox sshd. It checks the warning, the position and colour of the text, Scrollback, Tab before and after acceptance, and Go Home.
- `reconnect` opens the Last Place at launch, or Home, by the setting (`reconnect-on-start`).
- `logs` connects to the dev Host, relaunches, copies the previous launch's Log, and finds the connect summary and the connection id on the Connection's lines in it (`connect-log`).
- `host-server` proves the handshake, Host Writes, Go to, Browser Tabs and uploads against a real `muxify server` (`jest:host-server`).
- `host-server-contract` runs the contract script of the fake Host Server on a real `muxify server`, so the Jest tests' fake sends what the real server sends (`jest:host-server-contract`).
- `host-cli-install` installs the Host CLI on throwaway Linux machines (`jest:host-cli`).

## How to get to it (user POV)

- Open the app. Home shows a section for each Host: its name (`Collapse Dev Host`), one state line, `Options for Dev Host`, and its Board or Sessions under them (`Home view` picks).
- Press `Add Host` on Home.
- Press `Settings` on Home, then `Logs`.
- Stop the app on a Terminal Screen and open it again.

## Driving it with the e2e harness

Preconditions:

- The baseline in `README.md` holds.
- `hosts` saves a Second Host that reaches the sandbox and a Down Host on a closed port. It needs no real second Host.

- **Run the Hosts suite.** Run `scripts/ios-sim run iphone -- bash e2e/run.sh hosts`. It takes about 35 s (measured, 2 runs). The line reads `PASS hosts`.
- **Wait for the Host's section.** `wait 'label="Options for Dev Host"'`. A Host Problem shows in the section's header, with `Try Dev Host again`, and the rows stay, dimmed.
- **Open Settings.** `agent-device press 'role=button label="Settings"' --settle`. Then `wait 'label="Logs"'`.
- **Open the Hosts page.** On Settings, press `role=button label="Hosts"`, then `wait 'label="Add Host"'` (＋ in the bar). Press `Hosts` only after `Logs` shows: Home's bar has a `Hosts` button too. Edit in the bar shows the `Reorder` handles; a long press on a row opens its menu.
- **Copy a log.** Press `Logs`, then `Copy log`. The Note `Log copied` shows for 4 s: `wait 'label="Log copied"'`. There is no OK to press.
- **Prove the Host Server link.** Run `bash e2e/run.sh jest:host-server`. It needs no simulator. Jest prints every test as passed.
- **Prove the fake Host Server's contract.** Run `bash e2e/run.sh jest:host-server-contract`. It needs no simulator. A failure names the step and the key where the real server and the contract differ: change the contract in `src/test-support/host-server-contract.ts`, then the fake, until `pnpm test` passes again.

## Gotchas

- `jest:host-cli` makes OrbStack machines, about 170 s (measured, 2 runs). Run it only when you change the Host CLI install.
- A sandbox suite can call `link_fault on connection.drops '{"downMs":"until-end"}'` and `link_fault off connection.drops`. Both wait for their own App Log message. For a cold start, call `link_fault prepare connection.drops` before launch and `link_fault_wait on connection.drops` after launch. A missing acknowledgement gives TOOL. The catalogue in `src/ssh/link-faults/catalogue.ts` lists the other names.
- `host-problem` closes the sandbox's port on purpose. A Host Problem on another suite is a real failure.
- The app replaces its logs after 5 launches. Read `app-logs/` in the failure folder, not the simulator.

- `test-a-problem` starts Tests through Diagnostics, checks Home after a restart and resets the settings.
