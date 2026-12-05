# Home, Hosts and Settings

Home lists the saved Hosts. The user adds and orders Hosts, opens a Connection to one, and sees one Host Problem when a Host cannot be reached. Settings holds Reconnect on start and the Logs, which the user copies to send. Under it is the Host Server link and the phone's Host CLI install.

Suites: `hosts` `host-problem` `reconnect-on-start` `saved-logs` `connect-log` `jest:host-server` `jest:host-server-contract` `jest:host-cli`
Guards: `src/app/index.tsx` `src/app/host-form.tsx` `src/app/settings.tsx` `src/app/logs.tsx` `src/app/_layout.tsx` `src/components/hosts-section.tsx` `src/components/tailscale-section.tsx` `src/components/connection-screen.tsx` `src/components/banner.tsx` `src/components/log-menu.tsx` `src/ssh/connect-host.ts` `src/ssh/failures.ts` `src/ssh/host-connections.ts` `src/ssh/host-key.ts` `src/ssh/host-server*.ts` `src/test-support/fake-host-server*.ts` `src/test-support/host-server-contract.ts` `src/domain/reconnect.ts` `src/domain/host-order.ts` `src/domain/validate-host-draft.ts` `src/hooks/use-host-entry.ts` `src/hooks/use-copy-log.ts` `src/diagnostics/*` `src/storage/*` `src/settings/*` `src/tailnet/*` `src/topics/host-cli-install.ts` `modules/diagnostics/*` `modules/tailnet/*`

## Sub-features

- `hosts` shows three Hosts on Home and changes the Host order in Settings (`hosts`).
- `host-problem` shows one Host Problem per fault, once per screen, with one Try again (`host-problem`).
- `reconnect` opens the Last Place at launch, or Home, by the setting (`reconnect-on-start`).
- `logs` shows the current and previous launch in Logs and copies a log (`saved-logs`).
- `connect-log` connects to the dev Host and finds the connect summary and the connection id on the Connection's lines in the copied Log (`connect-log`).
- `host-server` proves the handshake, Host Writes, Go to, Browser Tabs and uploads against a real `muxify server` (`jest:host-server`).
- `host-server-contract` runs the contract script of the fake Host Server on a real `muxify server`, so the Jest tests' fake sends what the real server sends (`jest:host-server-contract`).
- `host-cli-install` installs the Host CLI on throwaway Linux machines (`jest:host-cli`).

## How to get to it (user POV)

- Open the app. Home shows `Host Dev Host`.
- Press `Add Host` on Home.
- Press `Settings` on Home, then `Logs`.
- Stop the app on a Terminal Screen and open it again.

## Driving it with the e2e harness

Preconditions:

- The baseline in `README.md` holds.
- `hosts` saves a Second Host that reaches the sandbox and a Down Host on a closed port. It needs no real second Host.

- **Run the Hosts suite.** Run `ios-sim run iphone -- bash e2e/run.sh hosts`. It takes about 35 s (measured, 2 runs). The line reads `PASS hosts`.
- **Open Settings.** `agent-device press 'role=button label="Settings"' --settle`. Then `wait 'label="Logs"'`.
- **Copy a log.** Press `Logs`, then `Copy log`. `label="Log copied"` shows.
- **Prove the Host Server link.** Run `env -u TMUX -u TMUX_PANE pnpm e2e:host-server`. It needs no simulator. Jest prints every test as passed.
- **Prove the fake Host Server's contract.** Run `env -u TMUX -u TMUX_PANE pnpm e2e:host-server-contract`. It needs no simulator. A failure names the step and the key where the real server and the contract differ: change the contract in `src/test-support/host-server-contract.ts`, then the fake, until `pnpm test` passes again.

## Gotchas

- `jest:host-cli` makes OrbStack machines, about 170 s (measured, 2 runs). Run it only when you change the Host CLI install.
- `host-problem` closes the sandbox's port on purpose. A Host Problem on another suite is a real failure.
- The app replaces its logs after 5 launches. Read `app-logs/` in the failure folder, not the simulator.
