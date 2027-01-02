import { renderExecCommand, type TmuxArgv } from './commands';
import type { CommandRunner } from './control-connection';
import { createCopiedText } from './copied-text';
import type { Grid } from './tmux-client';
import type { TerminalChannel, TmuxTransport } from './transport';

/** Names the Client that was told to end: before tmux 3.8 it stays listed for a moment, and drops each key. */
const ENDED_OPTION = '@muxify-ended';
const END = `set-option -sF ${ENDED_OPTION} "#{client_name}" ; detach-client`;
/** The key table that gives back a key that no screen took, by setting the option of the same name. */
const RETURN_TABLE = 'muxify-returned';
/** The key table of a Client whose menu is open. It has the binding of the probe only. */
const SCREEN_TABLE = 'muxify-screen';
/** A key that no one types. A menu takes it and does nothing. */
const PROBE = 'C-M-S-F12';
const IN_MODE = '#{!=:#{pane_in_mode},0}';
/** What tmux writes as it gives the terminal back. After it come only an empty screen and a word about the detach. */
const LEAVES = '\x1b[?1049l';

export interface ScreenSize {
  readonly cols: number;
  /** The rows of the Window. The terminal has the rows of the status line too. */
  readonly rows: number;
  readonly statusRows: number;
  readonly statusOnTop: boolean;
}

export interface TmuxScreenEvents {
  /** Before the Client attaches, so that a Surface can be ready for it. */
  onSize(size: ScreenSize): void;
  onOutput(bytes: Uint8Array): void;
  /** A key of copy mode, or a command, put text on the clipboard. */
  onCopied(text: string): void;
  /** The Client is gone: its screen closed, or the link broke. Not said after `close`. */
  onClosed(): void;
}

export interface TmuxScreen {
  /** Types one key by tmux's name. False when no screen was open by then, and the key reached no one. */
  press(key: string): Promise<boolean>;
  /** Whether a menu is still open. True for a screen that says itself when it closes. */
  stillOpen(): Promise<boolean>;
  /** Types into the terminal itself, for a popup or a mode. tmux reads the keys as those of this Client. */
  write(bytes: Uint8Array): Promise<void>;
  /** The Session that the Client shows now: a list can take it to another one. Null when it is gone. */
  session(): Promise<string | null>;
  /** The Window has a new size. */
  resize(window: Grid): void;
  close(): Promise<void>;
}

export function isPopup(command: string): boolean {
  return command.includes('display-popup');
}

/** Whether the command puts the Pane in a mode, which stays until a key ends it. Empty is a mode that is there. */
export function opensMode(command: string): boolean {
  return command === '' || /copy-mode|choose-|customize-mode|find-window|clock-mode|switch-mode/.test(command);
}

/** A command that returns before its screen closes, so only a key tells whether the screen is still open. */
function needsProbe(command: string): boolean {
  return command.includes('display-menu') || (!isPopup(command) && /\s-b\s/.test(command));
}

/** The command line of a Temporary Client that runs `command`, and ends when the screen that it opens is gone. */
export function screenAttachCommand(windowId: string, command: string, option: string, tmuxExecutablePath?: string): string {
  const probes = needsProbe(command);
  // `run-shell` reads the formats in its argument, and `##` keeps them for the command. It leaves `##[` as it is.
  const kept = command.replace(/#+(?![#[])/g, (signs) => signs + signs);
  const tells = `set-option -su ${ENDED_OPTION} ; set-option -s ${option} '#{client_name}'`;
  return `TERM=xterm-256color COLORTERM=truecolor exec ${renderExecCommand([
    '-T', 'RGB', 'attach-session', '-E', '-f', 'ignore-size,no-detach-on-destroy', '-t', windowId,
    ...(probes ? [';', 'switch-client', '-T', SCREEN_TABLE] : []),
    // In `run-shell -C` a command that fails leaves the commands after it.
    ';', 'run-shell', '-C', command === '' ? tells : `${tells} ; ${kept}`,
    ...(probes ? [';', 'send-keys', '-K', PROBE] : [';', 'if-shell', '-F', IN_MODE, '', END]),
  ], tmuxExecutablePath)}`;
}

function sizeOf(answer: string): (ScreenSize & { windowId: string }) | null {
  const [windowId, cols, rows, status, position] = answer.split(' ');
  if (!/^@\d+$/.test(windowId) || !(Number(cols) > 0) || !(Number(rows) > 0)) return null;
  // With no status line tmux draws a prompt over the last row of the Window.
  const statusRows = status === 'off' ? 0 : Number(status) || 1;
  return { windowId, cols: Number(cols), rows: Number(rows), statusRows, statusOnTop: position === 'top' };
}

/**
 * Opens a Temporary Client: a second tmux Client, with a terminal, for what only such a Client gets: a mode of a
 * Pane such as copy mode, a menu, a list or a prompt. `ignore-size` keeps the Window at its size.
 */
export async function openTmuxScreen({ transport, runner, command, token, tmuxExecutablePath }: {
  transport: TmuxTransport;
  /** The Control Connection, which types the keys: a terminal whose screen has closed cannot give a key back. */
  runner: CommandRunner;
  /** What opens the screen. Empty for a mode that is there already. */
  command: string;
  /** Names the option in which the Client says who it is. Different for each screen. */
  token: string;
  tmuxExecutablePath?: string;
}, events: TmuxScreenEvents): Promise<TmuxScreen> {
  const option = `@muxify-screen-${token}`;
  const prepared = await runner.runAll([
    ['display-message', '-p', '#{window_id} #{window_width} #{window_height} #{status} #{status-position}'],
    ['bind-key', '-T', RETURN_TABLE, 'Any', 'set-option', '-s', `@${RETURN_TABLE}`, '1'],
    ['bind-key', '-T', SCREEN_TABLE, PROBE, 'set-option', '-sF', ENDED_OPTION, '#{client_name}', ';', 'detach-client'],
  ]);
  const size = prepared[0].ok ? sizeOf(prepared[0].text[0] ?? '') : null;
  if (!size) throw new Error('tmux did not say which Window it shows');
  events.onSize(size);

  let closed = false;
  let leaving = false;
  let named!: (client: string | null) => void;
  const name = new Promise<string | null>((resolve) => { named = resolve; });
  let asking = false;
  let known = false;
  const askName = async () => {
    if (asking || known) return;
    asking = true;
    const reply = await runner.run(['display-message', '-p', `#{${option}}`]).catch(() => null);
    asking = false;
    const client = reply?.ok ? (reply.text[0] ?? '').trim() : '';
    // It goes into the commands below.
    if (!/^\/dev\/[A-Za-z0-9/]+$/.test(client)) return;
    known = true;
    named(client);
    await runner.run(['set-option', '-su', option]).catch(() => {});
  };

  const copied = createCopiedText(events.onCopied);
  const channel: TerminalChannel = await transport.openTerminal(
    screenAttachCommand(size.windowId, command, option, tmuxExecutablePath), { cols: size.cols, rows: size.rows + size.statusRows }, {
      onData: (data) => {
        if (closed || leaving) return;
        // The first output comes after the attach, so the Client has said its name or is about to.
        void askName();
        const bytes = new Uint8Array(data);
        copied.read(bytes);
        const end = indexOf(bytes, LEAVES);
        leaving = end >= 0;
        const shown = leaving ? bytes.subarray(0, end) : bytes;
        if (shown.length > 0) events.onOutput(shown);
      },
      onClosed: () => {
        named(null);
        if (closed) return;
        closed = true;
        events.onClosed();
      },
    });

  async function press(key: string): Promise<boolean> {
    const client = await name;
    if (client === null) return false;
    const isClient = `#{==:#{client_name},${client}}`;
    // One that waits for the key after the prefix is in no screen either.
    const idle = `#{&&:#{==:#{client_key_table},prefix},#{!=:${IN_MODE},1}}`;
    const commands: TmuxArgv[] = [
      ['list-clients', '-F', `#{?#{&&:${isClient},#{!=:#{${ENDED_OPTION}},#{client_name}}},there,}`],
      ['set-option', '-su', `@${RETURN_TABLE}`],
      ['if-shell', '-F', IN_MODE, '', `switch-client -c ${client} -T ${RETURN_TABLE}`],
      ['send-keys', '-K', '-c', client, '--', key],
      ['display-message', '-p', `#{?#{@${RETURN_TABLE}},returned,}`],
      ['list-clients', '-F', `#{?#{&&:${isClient},${idle}},returned,}`],
    ];
    // The command in `if-shell` answers too, so the answers are not one for each command.
    const [clients, ...replies] = await runner.runChain(commands);
    return clients.ok && clients.text.includes('there') && !replies.some((reply) => reply.text.includes('returned'));
  }

  return {
    press,
    stillOpen: async () => !needsProbe(command) || press(PROBE),
    async write(bytes) {
      // Before the attach the terminal would echo them, and tmux would read them before the screen is there.
      if ((await name) !== null && channel.isOpen()) channel.write(bytes);
    },
    async session() {
      const client = await name;
      if (client === null) return null;
      const reply = await runner.run(['list-clients', '-F', `#{?#{==:#{client_name},${client}},#{session_name},}`]);
      return (reply.ok && reply.text.find((line) => line !== '')) || null;
    },
    resize: ({ cols, rows }) => channel.resize({ cols, rows: rows + size.statusRows }),
    async close() {
      closed = true;
      await channel.close();
    },
  };
}

function indexOf(bytes: Uint8Array, ascii: string): number {
  for (let at = bytes.indexOf(0x1b); at >= 0; at = bytes.indexOf(0x1b, at + 1)) {
    let length = 1;
    while (length < ascii.length && bytes[at + length] === ascii.charCodeAt(length)) length += 1;
    if (length === ascii.length) return at;
  }
  return -1;
}
