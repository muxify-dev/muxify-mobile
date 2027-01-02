/**
 * Construction of the tmux commands Muxify sends.
 *
 * Two shapes exist, and the difference is who parses the line.
 *
 * - **Down the Control Connection.** tmux itself reads the line, so it is
 *   built as an argument list and rendered with tmux's quoting. There is no
 *   shell anywhere on this path and no `tmux` at the front: the command is
 *   already inside tmux.
 * - **On an exec channel.** Only the two things that happen before there is a
 *   Session to attach to — listing a Host's Sessions and making one. A shell
 *   reads that line, so it is rendered with shell quoting and the tmux binary
 *   in front.
 *
 * Commands are argument lists rather than strings for exactly that reason: the
 * same command has to be quoted two different ways, and a string built for one
 * is wrong for the other in a way nothing catches until a Session name has a
 * quote in it.
 *
 * Pure string building, no transport.
 */

import { createPaneSize } from '@/tmux/native-control';
import type { PaneMark, Seq } from '@/outbox/key-lane';
import type { RenderedPress } from './key-press';
import { tmuxAtLeast } from './tmux-version';
import type { Op, SplitHow, Verb } from '@/outbox/verb-lane';

/** One tmux command: the verb and its arguments, unquoted. */
export type TmuxArgv = string[];

/**
 * The text a read puts at the front of its format. tmux prints a format's
 * literal text as it is, so the tag starts every line of the read's answer.
 */
export type ReadTag = string & { readonly __brand: 'ReadTag' };

/**
 * A command that reads a format: each line of its answer starts with its tag.
 *
 * The Control Connection pairs a reply block with a command by order. A block
 * that answers no command, or a command that gets two, puts every later reply
 * one out of step. A write cannot tell, because each one answers with no
 * lines. A read can: a block without its tag is not its answer, and the read
 * waits for the next one. So a shift stops at the first read after it.
 *
 * Every read prints at least one line, so its true answer always carries the
 * tag. Each builder says why its read cannot be empty.
 */
export interface TmuxRead {
  readonly argv: TmuxArgv;
  readonly tag: ReadTag;
}

/** What a runner takes: a read, or any other command. */
export type TmuxCommand = TmuxArgv | TmuxRead;

/** A reply as far as these functions read one. */
interface ReplyText {
  readonly ok: boolean;
  readonly text: readonly string[];
}

/**
 * A read of one format. Names are short, because a list repeats the tag on
 * every line, and plain ASCII, because a client that is not UTF-8 gets `_`
 * for anything else. tmux expands nothing outside `#{…}`.
 */
function read(name: string, argv: TmuxArgv, format: string): TmuxRead {
  const tag = `<${name}>` as ReadTag;
  return { argv: [...argv, `${tag}${format}`], tag };
}

export function argvOf(command: TmuxCommand): TmuxArgv {
  return Array.isArray(command) ? command : command.argv;
}

/**
 * Whether a reply block is the answer to this command.
 *
 * Only a read can tell: any other command takes the block it gets. An
 * `%error` is a read's answer too, because tmux refused the read itself and
 * prints no format.
 */
export function isAnswerTo(command: TmuxCommand, reply: ReplyText): boolean {
  if (Array.isArray(command) || !reply.ok) return true;
  return reply.text.length > 0 && reply.text.every((line) => line.startsWith(command.tag));
}

/** The lines of a read's answer, each without its tag. A line without the tag is no part of it. */
export function readLines(read: TmuxRead, reply: Pick<ReplyText, 'text'>): string[] {
  return reply.text.flatMap((line) => (line.startsWith(read.tag) ? [line.slice(read.tag.length)] : []));
}

/**
 * Wraps a value in single quotes so a shell treats it as one literal argument.
 *
 * Session names come from the remote machine and Host paths come from user
 * input, so both reach a shell as untrusted text. Single quotes disable every
 * form of expansion; the only character that needs care is the single quote
 * itself, which is closed, escaped and reopened.
 */
export function shellQuote(value: string): string {
  return `'${value.split("'").join("'\\''")}'`;
}

/**
 * Wraps a value so tmux's own parser treats it as one literal argument.
 *
 * Measured against tmux 3.7c, by sending values through as `-t` targets and
 * reading the name back out of the error tmux answered with.
 *
 * Single quotes are wholly literal to tmux's lexer — `$`, `\`, `"`, `#`, `;`
 * and spaces all pass through untouched, including a backslash at the very
 * end. So they are used whenever the value has no single quote in it, which is
 * every Session name anyone has ever typed.
 *
 * A value that does contain one has to go in double quotes, where tmux expands
 * `${...}` and reads `\` as an escape; both are escaped, and `"` with them.
 *
 * What quoting cannot do anything about: some commands run their own format
 * expansion over an argument *after* tmux has lexed it — `new-session -s`
 * does, so a Session named `a#{b}c` is created as `ac`. That is tmux's
 * behaviour towards its own user, not something a client can or should undo.
 */
export function tmuxQuote(value: string): string {
  if (!value.includes("'") && !/[\x00-\x1f\x7f]/.test(value)) return `'${value}'`;
  return `"${value.replace(/[\x00-\x1f\x7f\\"$]/g, (character) =>
    /[\x00-\x1f\x7f]/.test(character)
      ? `\\${character.charCodeAt(0).toString(8).padStart(3, '0')}`
      : `\\${character}`,
  )}"`;
}

/**
 * Every argument is quoted, including the flags and the command name.
 *
 * Tempting to leave `-t` and `list-windows` bare for readability, and wrong:
 * quoting is what stops a *value* being read as syntax, and the way to decide
 * which is which would have to be a list of known flags. A Session named `-t`
 * would then match that list and go through unquoted. tmux's own lexer strips
 * the quotes before `getopt` sees anything, so a quoted flag is still a flag
 * and a quoted value is still a value — which makes quoting everything both
 * simpler and the only version with no gap in it.
 */

/** An argument list as one line for the Control Connection. */
export function renderControlCommand(argv: TmuxArgv): string {
  return argv.map(tmuxQuote).join(' ');
}

/**
 * A command as the Log may name it.
 *
 * Everything but what the user typed. `send-keys -H` carries the keystrokes
 * as hex, so a Log that quoted it would be a Log of passwords; it is written
 * down as a count of bytes instead. A named key from the Key Row — `Up`,
 * `C-c` — is a key and not text, and stays.
 */
export function describeCommand(argv: TmuxArgv): string {
  if (argv[0] === 'set-buffer') return `set-buffer (${argv.at(-1)?.length ?? 0} characters)`;
  // The arguments after the condition are the commands it runs, and those carry typed input.
  if (argv[0] === 'if-shell') {
    const target = argv.indexOf('-t');
    const condition = target >= 0 ? target + 2 : argv.findIndex((arg, at) => at > 0 && !arg.startsWith('-'));
    return `${argv.slice(0, condition + 1).join(' ')} (commands hidden)`;
  }
  if (argv[0] !== 'send-keys') return argv.join(' ');
  const target = argv.indexOf('-t');
  const named = target >= 0 ? argv[target + 1] : '?';
  const hex = argv.indexOf('-H');
  if (hex >= 0) return `send-keys -t ${named} -H (${argv.length - hex - 1} bytes)`;
  return `send-keys -t ${named} ${argv.slice(target + 2).join(' ')}`;
}

/**
 * An argument list as one line for a shell, with the tmux binary in front.
 *
 * `-u` says the client reads UTF-8. An SSH channel with no pty often has no
 * UTF-8 locale, and tmux then replaces every byte it cannot print in a reply
 * with `_`: the tab between the fields of a `-F` format too. A reply with no
 * tabs parses to no Windows and no Sessions, and the Attach waits forever.
 */
export function renderExecCommand(argv: TmuxArgv, tmuxExecutablePath?: string): string {
  const tmux = tmuxExecutablePath ? shellQuote(tmuxExecutablePath) : 'tmux';
  return [tmux, '-u', ...argv.map(shellQuote)].join(' ');
}

/**
 * The shell command line the Control Connection's channel runs.
 *
 * `-C` is control mode; `attach-session` rather than `new-session -A`, because
 * Muxify only ever attaches to a Session that already exists and `-A` would
 * silently create one. No PTY is requested for this channel — see the
 * transport seam — which is what leaves the Session's options alone.
 */
export function controlAttachCommand(sessionName: string, tmuxExecutablePath?: string): string {
  return renderExecCommand(['-C', 'attach-session', '-t', sessionName], tmuxExecutablePath);
}

/**
 * Lists Sessions: how many Windows each holds, and its name.
 *
 * The name comes first because a Session name may contain a tab and the count
 * beside it may not — see splitFields, which rejoins the overflow into the
 * field before the last one, which with two fields is the first.
 *
 * Whether anyone is attached is deliberately not asked for. It was a warning
 * that joining would shrink somebody's Window, which was true while Muxify
 * borrowed `window-size smallest` and is not true of a control client.
 *
 * Run on an exec channel from the Host Screen, and down the Control Connection
 * from the Session picker. The same arguments serve both.
 *
 * A Host with no tmux server running fails here; that is an empty Session
 * list, not a failure, and the caller must treat it as such.
 *
 * Down the Control Connection the answer is never empty: the phone is
 * attached to a Session. On an exec channel it can be, and there no block
 * is paired by order, so nothing waits for the tag.
 */
export function listSessionsCommand(): TmuxRead {
  return read('sessions', ['list-sessions', '-F'], '#{session_name}\t#{session_windows}');
}

/**
 * Creates a Session and leaves it running, detached.
 *
 * Detached (`-d`) because attaching is a separate step a moment later, and
 * because the channel this runs on has no terminal to hand a foreground
 * Session.
 *
 * `new-session` rather than `new-session -A`: if the name is already taken
 * this must fail loudly rather than silently hand back someone else's Session.
 * See ADR 0005.
 */
export function createSessionCommand(name: string): TmuxArgv {
  return ['new-session', '-d', '-s', name];
}

/** An exact target prevents a later edit from renaming a Session with a matching prefix. */
export function renameSessionCommand(previous: string, name: string): TmuxArgv {
  return ['rename-session', '-t', `=${previous}`, '--', name];
}

/** Addresses a Window as tmux writes it: `session:window`. */
function windowTarget(sessionName: string, windowIndex: number): string {
  return `${sessionName}:${windowIndex}`;
}

/**
 * Addresses whatever is current in a Session: its active Pane, in its current
 * Window.
 *
 * The trailing colon is load-bearing. A bare name is an *ambiguous* target:
 * tmux will read it as a Session, a Window index or a Pane index depending on
 * what it finds, and tmux's own default Session name is `0` — so `-t 0`
 * resolves to Pane 0 and every command aimed at "the current Pane" silently
 * hits the first one instead. The colon forces the Session reading.
 */
function currentPaneTarget(sessionName: string): string {
  return `${sessionName}:`;
}

/**
 * Lists the Windows of a Session: tmux's own id, the index, whether it is
 * active, how many Panes it holds, whether it is zoomed, what its active Pane
 * is running, and its name.
 *
 * The id is what notifications address a Window by — `%window-renamed @2 logs`
 * — so without it a pushed change could not be applied to the Window it is
 * about, and every notification would cost a re-read.
 *
 * The name sits second to last, as it does in the Sessions listing and for the
 * same reason: it is the one field that may contain a tab, and splitFields
 * rejoins the overflow into that position. Tab is the separator because a name
 * may contain spaces and colons but rarely a tab.
 *
 * A Session has at least one Window, and a Session that is gone is an
 * `%error`, so the answer is never empty.
 */
export function listWindowsCommand(sessionName: string): TmuxRead {
  return read(
    'windows',
    ['list-windows', '-t', sessionName, '-F'],
    '#{window_id}\t#{window_index}\t#{window_active}\t#{window_panes}' +
      '\t#{window_zoomed_flag}\t#{window_name}\t#{pane_current_command}',
  );
}

/**
 * Lists the Panes of one Window, same shape as Windows.
 *
 * Geometry is not asked for. `#{pane_left}` and friends report where a Pane is
 * being *drawn*, which for a zoomed Pane is the whole Window — and Muxify zooms
 * by default, so those coordinates would pile every Pane on top of the active
 * one. `#{window_layout}` describes the arrangement zoom is hiding; it repeats
 * on every line, which is the price of reading it without a second round trip.
 * See parseWindowLayout.
 *
 * A Window has at least one Pane, and a Window that is gone is an `%error`,
 * so the answer is never empty.
 */
export function listPanesCommand(sessionName: string, windowIndex: number): TmuxRead {
  return read(
    'panes',
    ['list-panes', '-t', windowTarget(sessionName, windowIndex), '-F'],
    '#{pane_index}\t#{pane_id}\t#{pane_current_command}\t#{pane_active}' +
      '\t#{pane_current_path}\t#{window_layout}',
  );
}

/** Moves the Client to another Window. */
export function selectWindowCommand(sessionName: string, windowIndex: number): TmuxArgv {
  return ['select-window', '-t', windowTarget(sessionName, windowIndex)];
}

/**
 * Moves the Client to another Pane, carrying the Zoom across.
 *
 * `-Z` is the whole of how Zoom survives picking a Pane, and it has to be tmux
 * that does it. A plain `select-pane` on a zoomed Window unzooms it, and a
 * control client is told so: measured on tmux 3.6, it publishes one
 * `%layout-change` whose flags are `*` — no `Z` — and the Panes appear as a
 * split. Putting the zoom back afterwards is two more round trips, and for
 * both of them the phone is drawing the split it is about to throw away, which
 * reads as a flick from one layout to the other on every tap.
 *
 * With `-Z` there is nothing to put back. tmux keeps the Window zoomed across
 * the selection and never publishes the unzoomed layout at all: the same
 * measurement shows `%layout-change … *Z`, `%window-pane-changed`,
 * `%layout-change … *Z`, and the newly picked Pane is the one filling the
 * Window. An unzoomed Window is left alone, so this is only ever "keep what is
 * there".
 */
export function selectPaneCommand(
  sessionName: string,
  windowIndex: number,
  paneIndex: number,
): TmuxArgv {
  return ['select-pane', '-Z', '-t', `${sessionName}:${windowIndex}.${paneIndex}`];
}

/** The same for a Pane that has only its id. */
export function selectPaneIdCommand(paneId: string): TmuxArgv {
  return ['select-pane', '-Z', '-t', paneId];
}

export type PaneDirection = 'left' | 'down' | 'up' | 'right';

const DIRECTION_FLAGS: Record<PaneDirection, string> = { left: '-L', down: '-D', up: '-U', right: '-R' };

/**
 * Moves the Client to the Pane beside the current one. tmux finds the
 * neighbour from the Layout, which is the honest one even while zoomed, and
 * `-Z` keeps the Zoom as selectPaneCommand does.
 */
export function selectPaneTowardCommand(sessionName: string, direction: PaneDirection): TmuxArgv {
  return ['select-pane', '-Z', DIRECTION_FLAGS[direction], '-t', currentPaneTarget(sessionName)];
}

/**
 * Points the Client at a different Session.
 *
 * This is how switching Session happens without tearing down the Control
 * Connection: the client follows, `%session-changed` arrives, and the Surface
 * is resynced from the new Session's Pane.
 */
export function switchSessionCommand(sessionName: string): TmuxArgv {
  return ['switch-client', '-t', sessionName];
}

/**
 * Tells tmux how big this Client is.
 *
 * The one thing a control client has to ask for. Measured against tmux 3.7c:
 * an unsized control client does not drag the Window at all — one reporting 80
 * columns sat on a 120x40 Window and left it there — and `refresh-client -C`
 * is what moves it. So sizing is opt-in, and Muxify has to opt in or the
 * Window never matches the phone.
 *
 * This sets no Session option. Under the default `window-size latest` the
 * Window follows the latest Client, and reverts when the Client goes. Nothing
 * is left behind to restore, which is the whole of ADR 0006. Asking for a size
 * is not enough to be the latest, though: see claimWindowCommand.
 */
export function resizeClientCommand(cols: number, rows: number): TmuxArgv {
  const grid = { cols: size(cols), rows: size(rows) };
  return createPaneSize().step(JSON.stringify({ event: 'command', grid })).split(' ');
}

/** The colours a Pane reports to the programs in it, as `#rrggbb`. */
export interface PaneColours {
  foreground: string;
  background: string;
}

/**
 * Tells tmux the colours this Client paints a Pane with.
 *
 * A program such as NeoVim asks the terminal for its background (OSC 11) to
 * choose between its light and dark look. tmux answers for the Pane, and a
 * control client that reports nothing gets black. `refresh-client -r` gives
 * tmux the answer as `<pane>:<OSC reply>`, one reply per command. Measured on
 * tmux 3.8: after it, OSC 10 and OSC 11 queries in the Pane get these
 * colours, and a program that turned on mode 2031 gets `ESC[?997;1n` (dark)
 * or `ESC[?997;2n` (light) when they change.
 */
export function reportPaneColoursCommands(paneId: string, colours: PaneColours): TmuxArgv[] {
  return [
    ['refresh-client', '-r', `${paneId}:\x1b]10;${oscColour(colours.foreground)}\x1b\\`],
    ['refresh-client', '-r', `${paneId}:\x1b]11;${oscColour(colours.background)}\x1b\\`],
  ];
}

/** `#fdf6e3` as an OSC colour reply writes it: `rgb:fdfd/f6f6/e3e3`. */
function oscColour(hex: string): string {
  const channels = [1, 3, 5].map((at) => hex.slice(at, at + 2).toLowerCase());
  return `rgb:${channels.map((channel) => channel + channel).join('/')}`;
}

/**
 * Every Pane of a Session, in every Window: the Panes to report colours to.
 * A Session has at least one Pane, so the answer is never empty.
 */
export function listSessionPanesCommand(sessionName: string): TmuxRead {
  return read('session-panes', ['list-panes', '-s', '-t', currentPaneTarget(sessionName), '-F'], '#{pane_id}');
}

/** The name tmux gives the Client that runs it: the phone's own. One line. */
export function ownClientNameCommand(): TmuxRead {
  return read('client', ['display-message', '-p'], '#{client_name}');
}

/**
 * Every Client on the server: its name, whether it is a control Client, and
 * its flags, among them `ignore-size` for a Listener. The phone that asks is
 * one of them, so the answer is never empty.
 */
export function listClientsCommand(): TmuxRead {
  return read('clients', ['list-clients', '-F'], '#{client_name}\t#{client_control_mode}\t#{client_flags}');
}

/** The version of the Host's tmux and its server's pid. One line. */
export function hostCommand(): TmuxRead {
  return read('host', ['display-message', '-p'], '#{version} #{pid}');
}

/**
 * Makes this Client the latest one on its Window, so the size it asks for next
 * is the size the Window takes.
 *
 * Measured against tmux 3.8 with a laptop client and a control client on one
 * Window. Once the laptop has typed, it is the latest, and `refresh-client -C`
 * from the control client changes nothing — not again, not at another size and
 * back. `send-keys` does not count as activity either. A bare `select-window`
 * does: it selects the Window that is already selected, which leaves the
 * Session's last-window mark alone, and it makes the control client the latest.
 * The phone got 115 columns of Claude Code written into a 49-column Surface
 * before this.
 */
export function claimWindowCommand(): TmuxArgv {
  return ['select-window'];
}

function size(value: number): number {
  return Math.max(1, Math.floor(value));
}

/**
 * Carries arbitrary bytes into a Pane.
 *
 * `-H` takes one hex byte per argument, which is how typed input reaches a
 * Pane with no PTY anywhere in the path. It is also why tmux's prefix key
 * never fires: these bytes go *into* the Pane, not through tmux's key table.
 * Every tmux verb therefore has to come from the app's own chrome. See ADR 0006.
 */
export function sendKeysCommand(paneId: string, bytes: Uint8Array): TmuxArgv {
  const hex: string[] = [];
  for (const byte of bytes) hex.push(byte.toString(16).padStart(2, '0'));
  return ['send-keys', '-t', paneId, '-H', ...hex];
}

/**
 * Sends one named key into a Pane.
 *
 * The name rather than the bytes, because which bytes are right depends on
 * what the Pane is running and only tmux knows. Measured on tmux 3.6: Up into
 * a shell is `ESC [ A`, and Up into anything that has turned DECCKM on — vim,
 * less, a full-screen TUI — is `ESC O A`. Sending the bytes from here would
 * mean tracking that mode per Pane, which is a second model of tmux's state of
 * exactly the kind ADR 0006 declined to keep.
 *
 * Not through tmux's key table either: `send-keys` puts the key into the Pane,
 * so a Meta key that happens to be the prefix is still just a key.
 */
export function sendKeyCommand(paneId: string, key: string): TmuxArgv {
  return ['send-keys', '-t', paneId, key];
}

/**
 * Names one Outbox. A new one for each Attach, so the numbers of another
 * phone or of an earlier run of the app are in another option.
 */
export type OutboxToken = string & { readonly __brand: 'OutboxToken' };

/**
 * The Pane option that holds the highest Seq the Pane took from one Outbox.
 *
 * A user option of the Pane, not a Session option: it changes nothing that
 * tmux or another client reads, and it ends with the Pane.
 */
export function inputOption(token: OutboxToken): string {
  return `@muxify-in-${token}`;
}

/**
 * Reads a Pane's mark: the Seq it took, the server, the Pane's process and
 * its program. The program is last, because it is the one free text.
 *
 * Colons between them, not the tabs of the other reads. Measured in a
 * container with no locale: tmux 3.0a and 3.2a print a tab as `_` to a client
 * that is not UTF-8, and a mark that cannot be read holds every key.
 *
 * Measured on tmux 3.2a and 3.8: for a Pane that is gone this does not fail.
 * It prints the server's pid and leaves the Pane's fields empty. On 3.0a it
 * fails with `can't find pane`. So the answer is one line or an `%error`.
 */
export function paneMarkCommand(paneId: string, option: string): TmuxRead {
  return read('mark', ['display-message', '-p', '-t', paneId], `#{${option}}:#{pid}:#{pane_pid}:#{pane_current_command}`);
}

/** The line of paneMarkCommand's answer, without its tag. Null when it is not a mark at all. */
export function parsePaneMark(line: string | undefined): Omit<PaneMark, 'refusesCopies'> | 'gone' | null {
  const [ack, serverPid, panePid, ...program] = (line ?? '').split(':');
  if (program.length === 0 || !/^\d+$/.test(serverPid)) return null;
  if (!/^\d+$/.test(panePid)) return 'gone';
  return {
    serverPid: Number(serverPid),
    panePid: Number(panePid),
    program: program.join(':'),
    ack: /^\d+$/.test(ack) ? (Number(ack) as Seq) : null,
  };
}

/**
 * True while the number in the option is below this one: a Pane's Seq, or a
 * Session's Op. Numeric: `#{<:9,10}` compares strings and is 0. `e|+:0,`
 * makes a target with no option read as 0.
 */
function optionBelow(option: string, value: number): string {
  return `#{e|<:#{e|+:0,#{${option}}},${value}}`;
}

/**
 * Whether a Host's tmux can refuse a line by itself. The numeric format
 * operators came with tmux 3.2 (CHANGES FROM 3.1c TO 3.2: "Add numeric
 * comparisons for formats"); `if-shell -F` is from 2.0.
 */
export function guardsLateLines(version: string): boolean {
  return tmuxAtLeast(version, 3, 2);
}

/** What one Batch types: a key, bytes, a paste that waits in a tmux buffer, or a clear. */
export type Typing =
  | RenderedPress
  | { readonly buffer: string; readonly submit: boolean }
  | { readonly clear: true };

/**
 * How long the program in a Pane has to answer `C-l` before the Scrollback is
 * dropped behind it.
 *
 * A shell answers by clearing its screen, and tmux moves a screen cleared
 * from the top into the Scrollback. Measured on tmux 3.8 down one Control
 * Connection: with no wait, `clear-history` ran first and the 24 lines came
 * back ten times out of ten; with 150 ms, none did.
 */
const CLEAR_SETTLE_MS = 250;

/**
 * The most code points in one `set-buffer`. Measured on tmux 3.8: a line
 * with 8000 bytes ran and one with 16000 was `yacc stack overflow`.
 */
const PASTE_CHUNK = 2048;

/**
 * Puts a paste in a tmux buffer, in commands that each stay below what tmux
 * can parse. Run them with `runAll`, before the line that pastes the buffer:
 * `runChain` joins its commands into one line. Code points, not UTF-16
 * units, so a chunk never ends inside a surrogate pair.
 */
export function stagePasteCommands(buffer: string, text: string): TmuxArgv[] {
  const points = Array.from(text);
  const commands: TmuxArgv[] = [];
  for (let offset = 0; offset < points.length; offset += PASTE_CHUNK) {
    const chunk = points.slice(offset, offset + PASTE_CHUNK).join('');
    commands.push(['set-buffer', '-b', buffer, ...(offset > 0 ? ['-a'] : []), '--', chunk]);
  }
  return commands;
}

/**
 * `-p` brackets the paste for a program that asked for it, `-r` keeps each
 * line break as a line feed, and `-d` deletes the buffer. Enter goes after a
 * pause, as in Remux: a program can take a fast Enter as part of the paste.
 * `run-shell` without `-b` holds the rest of the line until it ends.
 */
function typingCommands(paneId: string, typing: Typing): TmuxArgv[] {
  if ('key' in typing) return [sendKeyCommand(paneId, typing.key)];
  if ('bytes' in typing) return [sendKeysCommand(paneId, typing.bytes)];
  if ('clear' in typing) {
    return [sendKeyCommand(paneId, 'C-l'), ['run-shell', `sleep ${CLEAR_SETTLE_MS / 1000}`], clearHistoryCommand(paneId)];
  }
  const paste = ['paste-buffer', '-p', '-r', '-d', '-b', typing.buffer, '-t', paneId];
  return typing.submit ? [paste, ['run-shell', 'sleep 0.15'], sendKeyCommand(paneId, 'Enter')] : [paste];
}

/**
 * The line that types one Batch: the key, then the Pane's new Seq, then the
 * Pane's mark. Run it with `runChain`.
 *
 * tmux runs the key and the Seq back to back and skips the Seq when the key
 * failed, so the Seq is on the Pane only if the key went in. With `guarded`,
 * tmux types nothing when the Pane already has this Seq. That is the case of
 * a line from a lost Connection that arrives after the same Batch was sent
 * again. The mark is read in both cases, so a skipped line answers like a
 * delivered one. Measured on tmux 3.8 with `e2e/probe-input-guard.mjs`.
 *
 * A refused paste deletes its buffer, which no other line pastes.
 */
export function deliverCommands(
  paneId: string,
  typing: Typing,
  seq: Seq,
  option: string,
  guarded: boolean,
): TmuxArgv[] {
  const send = typingCommands(paneId, typing);
  const record = ['set-option', '-p', '-t', paneId, option, String(seq)];
  const mark = paneMarkCommand(paneId, option).argv;
  if (!guarded) return [...send, record, mark];
  const otherwise = 'buffer' in typing ? [renderControlCommand(['delete-buffer', '-b', typing.buffer])] : [];
  return [
    ['if-shell', '-F', '-t', paneId, optionBelow(option, seq), [...send, record].map(renderControlCommand).join(' ; '), ...otherwise],
    mark,
  ];
}

/**
 * The line that runs one Batch of a binding. `-K` looks the keys up in tmux's
 * key tables, as for a Client with a terminal.
 *
 * `-K` has no target: it types into the active Pane. So the line has none
 * either, its formats are of that Pane, and tmux types nothing while it is
 * another Pane than the one the keys were typed for. The Seq and the mark come
 * before the keys, because a binding can close the Pane that keeps them.
 */
export function bindCommand(paneId: string, keys: readonly string[], seq: Seq, option: string): TmuxArgv {
  const mark = renderControlCommand(paneMarkCommand(paneId, option).argv);
  const run = [
    renderControlCommand(['set-option', '-p', '-t', paneId, option, String(seq)]),
    mark,
    renderControlCommand(['send-keys', '-K', '--', ...keys]),
  ].join(' ; ');
  return ['if-shell', '-F', `#{&&:#{==:#{pane_id},${paneId}},${optionBelow(option, seq)}}`, run, mark];
}

/** Where this Client is: its active Pane, and how many modes cover it. Run it on the line after `bindCommand`. */
export function landingCommand(): TmuxRead {
  return read('landing', ['display-message', '-p'], '#{pane_id} #{pane_in_mode}');
}

/** The options that say how this Client's Session reads keys, in the order that the native key reader takes them. */
export function keyOptionsCommand(): TmuxRead {
  return read('key-options', ['display-message', '-p'],
    '#{prefix} #{prefix2} #{prefix-timeout} #{repeat-time} #{initial-repeat-time} #{key-table}');
}

/** Raises a Pane's Seq and types nothing, so a late line with that Seq is refused. */
export function burnSeqCommand(paneId: string, seq: Seq, option: string, guarded: boolean): TmuxArgv {
  const record = ['set-option', '-p', '-t', paneId, option, String(seq)];
  return guarded ? ['if-shell', '-F', '-t', paneId, optionBelow(option, seq), renderControlCommand(record)] : record;
}

/**
 * Reads back what is already on a Pane's screen.
 *
 * `%output` only carries what happens *next*, so a Surface that has just
 * attached would show an empty screen until something moved. This is the
 * missing half: the Pane as it already is.
 *
 * `-e` keeps the colours as escape sequences, `-N` keeps trailing spaces, and
 * `-p` writes to the reply rather than a buffer. No `-J`: joining wrapped
 * lines would reflow the screen to a width that is not the Pane's.
 */
export function capturePaneCommand(paneId: string): TmuxArgv {
  return ['capture-pane', '-t', paneId, '-p', '-e', '-N'];
}

/**
 * The same, over a range of the Pane's Scrollback.
 *
 * Negative line numbers are above the top of the screen: `-S -30 -E -1` is the
 * thirty lines that have scrolled off. This is how the Scrollback is read now
 * that tmux's copy-mode is not involved — see ticket 06.
 */
export function captureScrollbackCommand(
  paneId: string,
  startLine: number,
  endLine: number,
): TmuxArgv {
  return [
    'capture-pane',
    '-t',
    paneId,
    '-p',
    '-e',
    '-N',
    '-S',
    String(Math.floor(startLine)),
    '-E',
    String(Math.floor(endLine)),
  ];
}

/**
 * What a Selection needs of a range of a Pane, read in one go: how long the
 * Scrollback is, the rows as they are painted, and the same lines with the
 * wrapped rows joined.
 *
 * Written together so that tmux answers all three from one screen. The
 * Scrollback's length turns the range, which counts from the top of the
 * screen, into lines that keep their number while output arrives. The joined
 * capture is the only place tmux says which rows it wrapped.
 */
export function captureSelectionCommands(
  paneId: string,
  startLine: number,
  endLine: number,
): [history: TmuxRead, painted: TmuxArgv, joined: TmuxArgv] {
  const range = ['-S', String(Math.floor(startLine)), '-E', String(Math.floor(endLine))];
  return [
    read('history', ['display-message', '-p', '-t', paneId], '#{history_size}'),
    ['capture-pane', '-t', paneId, '-p', '-e', '-N', ...range],
    ['capture-pane', '-t', paneId, '-p', '-J', ...range],
  ];
}

/**
 * Everything about a Pane that a resync needs and the Layout does not say:
 * where the cursor is and whether the application shows it, whether the Pane is on the alternate screen, how much
 * Scrollback it has (tmux calls that `history_size`), and how big it is.
 *
 * The last two decide how a scroll behaves. On the alternate screen the
 * application is scrolling itself, so the gesture becomes input: wheel bytes
 * when it asked for the mouse, cursor keys when it did not — `less` and `man`
 * read nothing else, and tmux 3.6 dropped the `alternate-scroll` option that
 * used to do that translation. On the normal screen the gesture becomes a
 * `capture-pane` over the Scrollback instead. See ticket 06.
 *
 * One line, or an `%error` for a Pane that is gone.
 */
export function paneStateCommand(paneId: string): TmuxRead {
  return read(
    'pane-state',
    ['display-message', '-p', '-t', paneId],
    '#{cursor_x}\t#{cursor_y}\t#{alternate_on}\t#{history_size}' +
      '\t#{pane_width}\t#{pane_height}\t#{mouse_any_flag}\t#{cursor_flag}\t#{bracket_paste_flag}',
  );
}

/**
 * Captures what several Panes are showing, one command each.
 *
 * Written together and answered together, so a picker full of previews costs
 * one round trip rather than one per Pane — see `runAll`. Control mode is what
 * makes that possible: each command gets its own `%begin`/`%end`, so the
 * captures come back already separated. The exec path had to chain them with
 * `;` and put a marker between them, because a shell hands back one stream.
 *
 * No `-e` here, unlike a resync: a preview is drawn as plain text, and colour
 * escapes would be shown rather than obeyed.
 */
export function capturePanesCommand(targets: string[]): TmuxArgv[] {
  return targets.map((target) => ['capture-pane', '-t', target, '-p']);
}

/**
 * A Pane's text, for the clipboard.
 *
 * No `-e`: this is pasted into a chat or a file, where colour escapes are
 * noise. `-J` joins the lines the Pane wrapped, so a long command comes back
 * as the one line it was typed as.
 */
export function capturePaneTextCommand(paneId: string): TmuxArgv {
  return ['capture-pane', '-t', paneId, '-p', '-J'];
}

/**
 * Drops a Pane's Scrollback. What is on its screen stays.
 *
 * Not `send-keys -R` in front of it, which is the usual way to take the
 * screen too. Measured on tmux 3.8: `-R` resets the modes the program in the
 * Pane asked for. A program that hid the cursor gets it back, DECCKM goes off,
 * and bracketed paste goes off, so the next multi-line paste runs line by
 * line. The program clears its own screen instead, after `C-l`.
 */
function clearHistoryCommand(paneId: string): TmuxArgv {
  return ['clear-history', '-t', paneId];
}

/**
 * Toggles zoom on a Window's active Pane.
 *
 * tmux has no "zoom on" — `-Z` toggles — so the caller has to know the current
 * state, which `listWindowsCommand` reports as the zoomed flag.
 *
 * Aimed with a trailing colon; see currentPaneTarget for what a bare Session
 * name does instead, which is zoom the wrong Pane and select it into the
 * bargain.
 */
export function zoomPaneCommand(sessionName: string): TmuxArgv {
  return ['resize-pane', '-Z', '-t', currentPaneTarget(sessionName)];
}

/**
 * Splits `pane`, or the current one, beside it or below it. The current one is
 * aimed with a trailing colon — see currentPaneTarget — or it splits the first
 * Pane rather than the one the user is looking at.
 *
 * `zoomed` zooms the new Pane in the same step, so the phone never draws the
 * split that a later zoom would hide. tmux below 3.2 has no `-Z` here and
 * refuses the whole split.
 */
export function splitWindowCommand(sessionName: string, direction: 'right' | 'down', { zoomed, pane }: SplitHow): TmuxArgv {
  return [
    'split-window',
    direction === 'right' ? '-h' : '-v',
    ...(zoomed ? ['-Z'] : []),
    '-t',
    pane ?? currentPaneTarget(sessionName),
  ];
}

/** Adds a Window to a Session, after the current one. */
export function newWindowCommand(sessionName: string): TmuxArgv {
  return ['new-window', '-a', '-t', currentPaneTarget(sessionName)];
}

/**
 * The two Session options of one Verb guard: the highest Op the Session took,
 * and the Pane that Op made. User options, which tmux and other clients do
 * not read. The Pane is kept apart from the Op, which a comparison reads as a
 * number.
 */
export interface VerbOptions {
  readonly op: string;
  readonly pane: string;
}

export function verbOptions(token: OutboxToken): VerbOptions {
  return { op: `@muxify-op-${token}`, pane: `@muxify-op-pane-${token}` };
}

/**
 * Reads the server's pid, so a read of a server that started again shows,
 * then a Session's Op, the Pane that Op made, and the Pane that is active
 * now. One line, or an `%error` for a Session that is gone.
 */
export function sessionOpCommand(sessionName: string, options: VerbOptions): TmuxRead {
  return read(
    'op',
    ['display-message', '-p', '-t', currentPaneTarget(sessionName)],
    `#{pid}:#{${options.op}}:#{${options.pane}}:#{pane_id}`,
  );
}

/**
 * The line of sessionOpCommand's answer, without its tag: the Session's Op, 0 for none. Null when it is not that read.
 *
 * `madePane` is the Pane the Op made, as the guarded line recorded it, and
 * `activePane` the one active now, which is the made Pane only right after
 * the verb.
 */
export function parseSessionOp(
  line: string | undefined,
): { held: number; serverPid: number; madePane: string | null; activePane: string | null } | null {
  const fields = /^(\d+):(\d*):(%\d+)?:(%\d+)?$/.exec(line ?? '');
  return fields
    ? { held: Number(fields[2] || 0), serverPid: Number(fields[1]), madePane: fields[3] ?? null, activePane: fields[4] ?? null }
    : null;
}

/**
 * The line that runs one Session verb: the verb, then the Session's new Op and
 * the Pane the verb made, then a read of both. Run it with `runChain`.
 *
 * As with deliverCommands, tmux skips the Op when the verb failed. With
 * `guarded`, tmux runs nothing when the Session already has this Op: a line
 * of a lost Connection ran it, and this one is the copy. Only a guarded line
 * records the Pane: it is the only line that a read after a break can
 * judge, and a tmux below 3.2 never asks for that read. A split is `zoomed`
 * only on a guarded line, for the same limit.
 */
export function verbCommands(
  sessionName: string, verb: Verb, op: Op, options: VerbOptions, guarded: boolean, how: SplitHow,
): TmuxArgv[] {
  const target = currentPaneTarget(sessionName);
  const run = verb.kind === 'split' ? splitWindowCommand(sessionName, verb.direction, { ...how, zoomed: guarded && how.zoomed }) : newWindowCommand(sessionName);
  const record = ['set-option', '-t', target, options.op, String(op)];
  const recordPane = ['set-option', '-F', '-t', target, options.pane, '#{pane_id}'];
  const readOp = sessionOpCommand(sessionName, options).argv;
  if (!guarded) return [run, record, readOp];
  return [
    [
      'if-shell',
      '-F',
      '-t',
      target,
      optionBelow(options.op, op),
      [run, record, recordPane].map(renderControlCommand).join(' ; '),
    ],
    readOp,
  ];
}
