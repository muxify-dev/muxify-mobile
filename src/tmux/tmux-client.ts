import {
  bindCommand,
  keyOptionsCommand,
  landingCommand,
  capturePaneCommand,
  capturePaneTextCommand,
  captureSelectionCommands,
  captureScrollbackCommand,
  capturePanesCommand,
  burnSeqCommand,
  createSessionCommand,
  renameSessionCommand,
  deliverCommands,
  guardsLateLines,
  hostCommand,
  inputOption,
  listClientsCommand,
  listPanesCommand,
  listSessionPanesCommand,
  listSessionsCommand,
  listWindowsCommand,
  paneMarkCommand,
  paneStateCommand,
  parsePaneMark,
  parseSessionOp,
  readLines,
  sessionOpCommand,
  claimWindowCommand,
  ownClientNameCommand,
  reportPaneColoursCommands,
  resizeClientCommand,
  selectPaneCommand,
  selectPaneIdCommand,
  selectPaneTowardCommand,
  selectWindowCommand,
  stagePasteCommands,
  switchSessionCommand,
  verbCommands,
  verbOptions,
  zoomPaneCommand,
  type PaneColours,
  type OutboxToken,
  type PaneDirection,
  type TmuxArgv,
  type TmuxRead,
  type Typing,
} from './commands';
import type { KeyTables, Landing } from './key-bindings';
import type { CommandReply, CommandRunner } from './control-connection';
import type { Batch, DeliverResult, Seq } from '@/outbox/key-lane';
import { keyNamingFor, renderPress, type KeyNaming } from './key-press';
import { paneNumber, parseWindowLayout, type PaneRect } from './layout';
import { selectionRows, type SelectionRow } from './selection-rows';
import { TmuxError } from './tmux-error';
import type { TmuxTransport } from './transport';
import { openTmuxScreen, type TmuxScreen, type TmuxScreenEvents } from './tmux-screen';
import { tmuxAtLeast } from './tmux-version';
import type { SentVerb, SplitHow, VerbAnswer, VerbServer } from '@/outbox/verb-lane';

export { TmuxError };

/** A tmux Session on a Host. */
export interface Session {
  name: string;
  /** How many Windows it holds, which is all a picker needs to describe it. */
  windowCount: number;
}

/** A tmux Window inside a Session. */
export interface Window {
  /** tmux's own handle, as tmux writes it: `@2`. What notifications name. */
  id: string;
  index: number;
  name: string;
  active: boolean;
  /** How many Panes it holds, which is what makes a preview worth showing. */
  paneCount: number;
  /** Whether its active Pane is zoomed to fill the Window. */
  zoomed: boolean;
  /** What the active Pane is running, as tmux reports it. */
  command: string;
}

/** A tmux Pane inside a Window. */
export interface Pane {
  index: number;
  /** tmux's own handle for the Pane, as tmux writes it: `%3`. */
  id: string;
  /** The command currently running in the Pane, as tmux reports it. */
  command: string;
  active: boolean;
  /**
   * The Pane's working directory. What a Pane is doing is mostly where it is,
   * and it is the only field that differs between Panes of the same Session —
   * `#{pane_title}` is the Host's name on every one of them.
   */
  path: string;
  /**
   * Where the Pane sits in the Window's grid, in cells, as the Window's layout
   * has it — which is where it will be once zoom is turned off, not where a
   * zoomed Pane is currently painted. Zero throughout for a Pane the layout
   * does not mention, which nothing should try to draw. See parseWindowLayout.
   */
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * What a Pane is doing, as far as anything outside it can tell.
 *
 * Read on Attach and on every switch, because it is what a resync needs and
 * what decides how a scroll gesture behaves. `alternate` is the whole of that
 * decision: a full-screen application is handed the wheel and scrolls itself,
 * and a shell at a prompt has its Scrollback painted from a capture.
 */
export interface PaneState {
  cursorColumn: number;
  cursorRow: number;
  alternate: boolean;
  /**
   * How many lines of Scrollback tmux is holding above the screen, bounded by
   * its `history-limit`. tmux's own name for it is `history_size`.
   */
  scrollbackLines: number;
  width: number;
  height: number;
  /**
   * Whether the application in the Pane asked for mouse events. A full-screen
   * one that did will act on a wheel event; one that did not will ignore it
   * entirely, and has to be sent cursor keys instead.
   */
  wantsMouse: boolean;
  /**
   * Whether the application in the Pane shows the terminal's cursor. Claude
   * Code, Codex and most full-screen programs hide it (`ESC[?25l`) once, at
   * their start, and draw a cursor of their own.
   */
  cursorShown: boolean;
  /**
   * Whether the program in the Pane asked for bracketed paste, so that a
   * paste reaches it as one piece. `paste-buffer -p` brackets a paste only
   * for a program that asked; for any other, each line break of the paste is
   * an Enter. Measured on tmux 3.8: true for bash 5, false for `cat` and for
   * a bash with `enable-bracketed-paste off`. False where tmux cannot say.
   */
  bracketedPaste: boolean;
}

/** One range of a Pane, captured for a Selection. */
export interface SelectionCapture {
  /** The rows as `capture-pane -e -N` gave them, to paint. */
  lines: Uint8Array[];
  /** The line of the first row, counted from the first line of the Scrollback. */
  top: number;
  /** The same rows as text, cut to a Surface this many columns wide. */
  rows(cols: number): SelectionRow[];
}

/** The Surface's cell grid, used to size the Client. */
export interface Grid {
  cols: number;
  rows: number;
}

/**
 * Whether two grids are the same shape.
 *
 * Beside the type rather than in each of the three modules that asks: the
 * sizing module, the scheduler inside it and the Pane view all decide whether
 * something is worth acting on by exactly this comparison, and three copies of
 * it is three places for one of them to start comparing by reference.
 */
export function sameGrid(a: Grid | null | undefined, b: Grid | null | undefined): boolean {
  if (!a || !b) return false;
  return a.cols === b.cols && a.rows === b.rows;
}

function landingOf(line = ''): Landing | null {
  const [pane, modes] = line.split(' ');
  return pane.startsWith('%') ? { paneId: pane, inMode: modes !== '0' } : null;
}

/**
 * Speaks tmux over a CommandRunner.
 *
 * The runner is the Control Connection once a Session is open, and a one-shot
 * exec runner for the two things that happen before there is one. Neither is
 * this class's business: it builds commands and reads replies.
 *
 * Nothing here reads, sets or restores a Session option. That is not an
 * omission — it is what the migration to control mode was for. See ADR 0006.
 */
export class TmuxClient {
  /** The zoom request in flight, which the next one waits for. See setZoom. */
  private zooming: Promise<void> = Promise.resolve();

  constructor(private readonly runner: CommandRunner) {}

  /**
   * The Sessions running on the Host.
   *
   * A Host with no tmux server is an empty list, not a failure — tmux exits
   * non-zero for that, and treating it as an error would make every fresh
   * machine look broken.
   */
  async listSessions(): Promise<Session[]> {
    const read = listSessionsCommand();
    const reply = await this.runner.run(read);

    if (!reply.ok) {
      if (meansNoServer(reply)) return [];
      throw failure('list Sessions', reply);
    }

    return readLines(read, reply).flatMap((line) => {
      const fields = splitFields(line, 2);
      if (!fields) return [];
      const [name, windowCount] = fields;
      return [{ name, windowCount: countOf(windowCount) }];
    });
  }

  /**
   * Creates a Session on the Host and leaves it running.
   *
   * Unlike a listing, a failure is reported: the name may already be taken,
   * and silently handing back the Session that owns it would be worse than an
   * error. See ADR 0005.
   */
  async createSession(name: string): Promise<void> {
    await this.mustRun('create Session', createSessionCommand(name));
  }

  async renameSession(previous: string, name: string): Promise<void> {
    await this.mustRun('rename Session', renameSessionCommand(previous, name));
  }

  /** The Windows of a Session. A Session that has vanished reads as none. */
  async listWindows(sessionName: string): Promise<Window[]> {
    const read = listWindowsCommand(sessionName);
    const reply = await this.runner.run(read);

    if (!reply.ok) {
      if (meansNoServer(reply) || meansMissingTarget(reply)) return [];
      throw failure('list Windows', reply);
    }

    return readLines(read, reply).flatMap((line) => {
      const fields = splitFields(line, 7);
      if (!fields) return [];
      const [id, index, active, paneCount, zoomed, name, command] = fields;
      const parsed = Number(index);
      if (!Number.isInteger(parsed)) return [];
      return [
        {
          id,
          index: parsed,
          name,
          active: active === '1',
          paneCount: countOf(paneCount),
          zoomed: zoomed === '1',
          command,
        },
      ];
    });
  }

  /** The Panes of one Window. A Window that has vanished reads as none. */
  async listPanes(sessionName: string, windowIndex: number): Promise<Pane[]> {
    const read = listPanesCommand(sessionName, windowIndex);
    const reply = await this.runner.run(read);

    if (!reply.ok) {
      if (meansNoServer(reply) || meansMissingTarget(reply)) return [];
      throw failure('list Panes', reply);
    }

    const nowhere: PaneRect = { left: 0, top: 0, width: 0, height: 0 };
    // Every line carries the same layout, so the first one that parses settles
    // where all of them are. See listPanesCommand for why it is asked for.
    let layout = new Map<number, PaneRect>();

    return readLines(read, reply).flatMap((line) => {
      const fields = splitFields(line, 6);
      if (!fields) return [];
      const [index, id, command, active, path, windowLayout] = fields;
      const parsed = Number(index);
      if (!Number.isInteger(parsed)) return [];
      if (layout.size === 0) layout = parseWindowLayout(windowLayout);
      return [
        {
          index: parsed,
          id,
          command,
          active: active === '1',
          path,
          ...(layout.get(paneNumber(id)) ?? nowhere),
        },
      ];
    });
  }

  /**
   * Moves the Client to another Window.
   *
   * Unlike a listing, a failure here is reported: the user asked for this
   * explicitly and silently doing nothing would be worse than an error.
   */
  async selectWindow(sessionName: string, windowIndex: number): Promise<void> {
    await this.mustRun('select Window', selectWindowCommand(sessionName, windowIndex));
  }

  /** Moves the Client to another Pane. */
  async selectPane(sessionName: string, windowIndex: number, paneIndex: number): Promise<void> {
    await this.mustRun('select Pane', selectPaneCommand(sessionName, windowIndex, paneIndex));
  }

  /** Selects a Pane by its id, which stays right when a split moves the indexes. */
  async selectPaneId(paneId: string): Promise<void> {
    await this.mustRun('select Pane', selectPaneIdCommand(paneId));
  }

  /** Moves the Client to the Pane beside the current one. */
  async selectPaneToward(sessionName: string, direction: PaneDirection): Promise<void> {
    await this.mustRun('select Pane', selectPaneTowardCommand(sessionName, direction));
  }

  /**
   * Points the Client at a different Session.
   *
   * The Control Connection stays open throughout: tmux answers with
   * `%session-changed`, the Topology is read again, and the Surface is
   * resynced from the new Session's Pane. This is why switching Session does
   * not cost a reconnect.
   */
  async switchSession(sessionName: string): Promise<void> {
    await this.mustRun('switch Session', switchSessionCommand(sessionName));
  }

  /**
   * Tells tmux how big this Client is.
   *
   * The only size Muxify sets, and it sets no Session option to do it. Under
   * tmux's default `window-size latest` the Window follows this Client once it
   * is the latest, and goes back when the Client leaves — ordinary tmux
   * sizing, with nothing to restore. See claimWindowCommand.
   */
  async resizeClient(grid: Grid): Promise<void> {
    // Written together: tmux runs them in the order they arrive, and nothing
    // else gets between the claim and the size it is for.
    await Promise.all([
      this.mustRun('claim the Window', claimWindowCommand()),
      this.mustRun('resize the Client', resizeClientCommand(grid.cols, grid.rows)),
    ]);
  }

  /** The ids of every Pane in a Session, in every Window. */
  async sessionPaneIds(sessionName: string): Promise<string[]> {
    const read = listSessionPanesCommand(sessionName);
    const reply = await this.runner.run(read);
    return reply.ok ? readLines(read, reply).map((line) => line.trim()).filter((id) => id.length > 0) : [];
  }

  /**
   * The names of the other screens on the server: the control Clients other
   * than this one that attached without `ignore-size`. A Listener, such as
   * desktop Muxify's or a Host Server's, asks for `ignore-size` and is not a
   * screen. A refusal reads as none.
   */
  async otherScreens(): Promise<Set<string>> {
    const reads = [ownClientNameCommand(), listClientsCommand()];
    const [own, clients] = await this.runner.runAll(reads);
    if (!own?.ok || !clients?.ok) return new Set();
    const self = readLines(reads[0], own)[0]?.trim();
    return new Set(readLines(reads[1], clients).flatMap((line) => {
      const [name, control, flags] = line.split('\t');
      if (!name || name === self || control !== '1') return [];
      return (flags ?? '').split(',').includes('ignore-size') ? [] : [name];
    }));
  }

  /**
   * Tells tmux the colours these Panes are painted with, so that a program
   * asking for them gets the Theme's. See reportPaneColoursCommands.
   *
   * A refusal is not an error: a tmux older than `refresh-client -r` cannot
   * answer for the Pane, and the Session works the same without it.
   */
  async reportPaneColours(paneIds: readonly string[], colours: PaneColours): Promise<void> {
    await this.runner.runAll(paneIds.flatMap((id) => reportPaneColoursCommands(id, colours)));
  }

  /**
   * Types one Batch into a Pane and answers with the Pane's mark, which says
   * whether the Batch is there. Rejects only when the Connection ends.
   */
  async deliver(paneId: string, batch: Batch, token: OutboxToken): Promise<DeliverResult> {
    const { naming, guarded } = await this.host();
    const { key, seq } = batch;
    const option = inputOption(token);
    const mark = paneMarkCommand(paneId, option);
    const type = async (typing: Typing) =>
      deliveryOf(await this.runner.runChain(deliverCommands(paneId, typing, seq, option, guarded)), mark, guarded);
    switch (key.kind) {
      case 'text':
        return type({ bytes: Uint8Array.from(key.bytes) });
      case 'key':
        return type(typeof key.key === 'string' ? { key: key.key } : renderPress(key.key, naming));
      case 'clear':
        return type({ clear: true });
      case 'binding':
        return (await this.bind(paneId, batch, token)).result;
      case 'paste': {
        // New for each write: a staging line of a lost Connection that
        // arrives late then fills a buffer that no line pastes.
        const buffer = `muxify-${token}-${seq}-${Math.random().toString(36).slice(2, 10)}`;
        const staged = await this.runner.runAll(stagePasteCommands(buffer, key.text));
        const failed = staged.find((reply) => !reply.ok);
        const result = failed
          ? { refused: failed.text.join(' ').trim() || 'tmux did not take the paste' }
          : await type({ buffer, submit: key.message !== null });
        // `paste-buffer -d` deletes the buffer only when it pasted. Any other
        // end leaves the text, maybe a password, in tmux. A missing buffer
        // makes `delete-buffer` fail, and that changes nothing here.
        const pasted = result !== 'gone' && !('refused' in result) && result.ack !== null && result.ack >= seq;
        if (!pasted) await this.runner.run(['delete-buffer', '-b', buffer]);
        return result;
      }
    }
  }

  /** Runs the keys of a tmux binding, and then asks where this Client is. */
  async bind(paneId: string, { key, seq }: Batch, token: OutboxToken): Promise<{ result: DeliverResult; landing: Landing | null }> {
    if (key.kind !== 'binding') throw new Error('This Batch is not a binding');
    const option = inputOption(token);
    const mark = paneMarkCommand(paneId, option);
    const where = landingCommand();
    // Both at once: tmux reads the second line when the keys of the first had their effect.
    const [replies, landed] = await Promise.all([
      this.runner.runChain([bindCommand(paneId, key.keys, seq, option)]),
      this.runner.run(where),
    ]);
    // The mark is not the last reply, and a command of the binding can fail after it.
    const marked = replies.find((reply) => reply.ok && parsePaneMark(readLines(mark, reply)[0]) !== null);
    return {
      result: deliveryOf(marked ? [marked] : replies, mark, true),
      landing: landed.ok ? landingOf(readLines(where, landed)[0]) : null,
    };
  }

  /** Opens a Temporary Client that runs `command`. This control Client types its keys. */
  openScreen(transport: TmuxTransport, command: string, token: string, tmuxExecutablePath: string | undefined, events: TmuxScreenEvents): Promise<TmuxScreen> {
    return openTmuxScreen({ transport, runner: this.runner, command, token, tmuxExecutablePath }, events);
  }

  /** Whether a mode of tmux, such as copy mode, covers the active Pane. */
  async inMode(): Promise<boolean> {
    const where = landingCommand();
    return landingOf(readLines(where, await this.runner.run(where))[0])?.inMode ?? false;
  }

  /** Scrolls the mode of the active Pane, up for a positive number. A list moves its selection. */
  async scrollMode(lines: number): Promise<void> {
    const count = String(Math.abs(lines));
    const up = lines > 0;
    await this.runner.run(['if-shell', '-F', '#{||:#{==:#{pane_mode},copy-mode},#{==:#{pane_mode},view-mode}}',
      `send-keys -X -N ${count} scroll-${up ? 'up' : 'down'}`, `send-keys -N ${count} ${up ? 'Up' : 'Down'}`]);
  }

  /** The Host's key tables, or null when its tmux is older than 3.4, where `send-keys` has no `-K`. */
  async keyTables(): Promise<KeyTables | null> {
    if (!(await this.host()).keyTables) return null;
    const options = keyOptionsCommand();
    const [keys, values] = await this.runner.runAll([['list-keys'], options]);
    if (!keys?.ok || !values?.ok) return null;
    return { listKeys: keys.text.join('\n'), options: (readLines(options, values)[0] ?? '').split(' ') };
  }

  /** The Pane's mark alone. Rejects only when the Connection ends. */
  async readMark(paneId: string, token: OutboxToken): Promise<DeliverResult> {
    const { guarded } = await this.host();
    const mark = paneMarkCommand(paneId, inputOption(token));
    return deliveryOf([await this.runner.run(mark)], mark, guarded);
  }

  /** Makes the Pane refuse a Batch that a lost Connection may still deliver. */
  async burn(paneId: string, seq: Seq, token: OutboxToken): Promise<DeliverResult> {
    const { guarded } = await this.host();
    const option = inputOption(token);
    const mark = paneMarkCommand(paneId, option);
    return deliveryOf(await this.runner.runChain([burnSeqCommand(paneId, seq, option, guarded), mark.argv]), mark, guarded);
  }

  /** Whether this Host's tmux refuses a late line by itself; see guardsLateLines. */
  async guardsLateLines(): Promise<boolean> {
    return (await this.host()).guarded;
  }

  /** The tmux server that a split or New Window tapped now goes to. */
  async verbServer(): Promise<VerbServer> {
    const { guarded, serverPid } = await this.host();
    return { guarded, serverPid };
  }

  /** Read once per Connection: a Host's tmux does not change under it. */
  private abilities: Promise<{ naming: KeyNaming; keyTables: boolean } & VerbServer> | null = null;

  private host(): Promise<{ naming: KeyNaming; keyTables: boolean } & VerbServer> {
    const read = hostCommand();
    this.abilities ??= this.runner
      .run(read)
      .then((reply) => {
        const [version = '', pid = ''] = reply.ok ? readLines(read, reply).join('').trim().split(' ') : [];
        return {
          naming: keyNamingFor(version),
          guarded: guardsLateLines(version),
          keyTables: tmuxAtLeast(version, 3, 4),
          serverPid: /^\d+$/.test(pid) ? Number(pid) : null,
        };
      })
      .catch(() => {
        this.abilities = null;
        return { naming: 'classic' as const, guarded: false, keyTables: false, serverPid: null };
      });
    return this.abilities;
  }

  /**
   * What is already on a Pane's screen, as bytes ready for the Surface.
   *
   * The first half of a resync: `%output` carries only what happens next, so
   * without this an Attach shows an empty screen until something moves.
   */
  async captureNative(paneId: string, tag: number, grid: Grid, cursor: boolean) {
    if (!this.runner.captureNative) throw new Error('No native screen reader');
    const read = paneStateCommand(paneId);
    const reply = await this.runner.captureNative(paneId, tag, grid.cols, grid.rows, cursor, read);
    return this.parsePaneState(read, reply);
  }

  async captureScreen(paneId: string, captured: () => void) {
    const read = paneStateCommand(paneId);
    const [state, screen] = await this.runner.readPair(read, capturePaneCommand(paneId), captured);
    return { state: this.parsePaneState(read, state), lines: screen?.ok ? screen.lines : [] };
  }

  /**
   * A range of a Pane's Scrollback, as bytes.
   *
   * Line numbers are tmux's: negative is above the top of the screen. This is
   * how the Scrollback is read now that tmux's copy-mode is not involved — see
   * ticket 06.
   */
  async captureScrollback(
    paneId: string,
    startLine: number,
    endLine: number,
  ): Promise<Uint8Array[]> {
    const reply = await this.runner.run(captureScrollbackCommand(paneId, startLine, endLine));
    return reply.ok ? reply.lines : [];
  }

  /**
   * A range of a Pane for a Selection: the rows to paint, and their text.
   *
   * A failure is reported: the user pressed on this text to select it.
   */
  async captureSelection(
    paneId: string,
    startLine: number,
    endLine: number,
  ): Promise<SelectionCapture> {
    const commands = captureSelectionCommands(paneId, startLine, endLine);
    const replies = await this.runner.runAll(commands);
    const [history, painted, joined] = replies;
    const refused = replies.find((reply) => !reply.ok);
    if (!history || !painted || !joined || refused) {
      throw failure('read the Pane text', refused ?? { ok: false, lines: [], text: [] });
    }
    const top = countOf(readLines(commands[0], history)[0] ?? '') + Math.floor(startLine);
    return {
      lines: painted.lines,
      top,
      rows: (cols) => selectionRows(painted.text, joined.text, top, cols),
    };
  }

  /**
   * Where the cursor is, what kind of screen the Pane is showing, and how much
   * Scrollback is behind it.
   *
   * Undefined when tmux will not say, which is a Pane that has gone. The
   * caller should leave things as they are rather than guess.
   */
  async paneState(paneId: string): Promise<PaneState | undefined> {
    const read = paneStateCommand(paneId);
    return this.parsePaneState(read, await this.runner.run(read));
  }

  private parsePaneState(read: TmuxRead, reply: CommandReply): PaneState | undefined {
    if (!reply.ok) return undefined;
    const fields = splitFields(readLines(read, reply)[0] ?? '', 9);
    if (!fields) return undefined;
    const [column, row, alternate, scrollback, width, height, wantsMouse, cursorShown, bracketedPaste] = fields;
    return {
      cursorColumn: countOf(column),
      cursorRow: countOf(row),
      alternate: alternate === '1',
      scrollbackLines: countOf(scrollback),
      width: countOf(width),
      height: countOf(height),
      wantsMouse: wantsMouse === '1',
      cursorShown: cursorShown !== '0',
      bracketedPaste: bracketedPaste === '1',
    };
  }

  /**
   * What each of these Panes is showing right now, keyed by target.
   *
   * One round trip for all of them; see capturePanesCommand. A Pane that fails
   * to capture is simply absent, because a preview is worth exactly nothing
   * when it costs a working picker.
   */
  async capturePanes(targets: string[]): Promise<Map<string, string[]>> {
    const previews = new Map<string, string[]>();
    if (targets.length === 0) return previews;

    let replies: CommandReply[];
    try {
      replies = await this.runner.runAll(capturePanesCommand(targets));
    } catch {
      return previews;
    }

    targets.forEach((target, index) => {
      const reply = replies[index];
      if (reply?.ok) previews.set(target, reply.text);
    });
    return previews;
  }

  /**
   * What a Pane shows, as text for the clipboard: wrapped lines joined, and
   * the empty lines under the prompt left off.
   *
   * A failure is reported, unlike a preview: the user asked for this text.
   */
  async capturePaneText(paneId: string): Promise<string> {
    const reply = await this.runner.run(capturePaneTextCommand(paneId));
    if (!reply.ok) throw failure('copy the Pane text', reply);
    let end = reply.text.length;
    while (end > 0 && reply.text[end - 1].trim() === '') end -= 1;
    return reply.text.slice(0, end).join('\n');
  }

  /**
   * Zooms or unzooms the Session's active Pane, one request at a time.
   *
   * tmux has only a toggle, so each request reads the Window and then toggles
   * it. Two requests in flight at once both read an unzoomed Window and both
   * toggle, which leaves it unzoomed. A verb's own re-apply and the Attach
   * noticing that tmux dropped the zoom are two such requests. Waiting for the
   * one before means each reads the Window after the last toggle landed.
   */
  setZoom(sessionName: string, zoomed: boolean): Promise<void> {
    const turn = this.zooming.then(() => this.zoomNow(sessionName, zoomed));
    this.zooming = turn.catch(() => undefined);
    return turn;
  }

  private async zoomNow(sessionName: string, zoomed: boolean): Promise<void> {
    const windows = await this.listWindows(sessionName);
    const active = windows.find((window) => window.active);
    if (!active || active.zoomed === zoomed) return;
    // Zooming a Window with one Pane does nothing in tmux, and asking costs a
    // round trip nobody sees the benefit of.
    if (active.paneCount < 2) return;
    await this.mustRun('zoom Pane', zoomPaneCommand(sessionName));
  }

  /**
   * Runs a split or a New Window and answers with the Session's Op, which
   * says whether it ran, and the Pane it made. `how` is
   * for a split. Rejects only when the Connection ends.
   */
  async runVerb(sent: SentVerb, token: OutboxToken, how: SplitHow): Promise<VerbAnswer> {
    const { guarded } = await this.host();
    const options = verbOptions(token);
    return verbAnswerOf(
      await this.runner.runChain(verbCommands(sent.session, sent.verb, sent.op, options, guarded && sent.guarded, how)),
      sessionOpCommand(sent.session, options),
    );
  }

  /** The Session's Op and the Pane it made. Rejects only when the Connection ends. */
  async readOp(sessionName: string, token: OutboxToken): Promise<VerbAnswer> {
    const read = sessionOpCommand(sessionName, verbOptions(token));
    return verbAnswerOf([await this.runner.run(read)], read);
  }

  private async mustRun(what: string, argv: TmuxArgv): Promise<void> {
    const reply = await this.runner.run(argv);
    if (!reply.ok) throw failure(what, reply);
  }
}

/** A tmux count or coordinate, or 0 when it is not a number. */
function countOf(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Splits a tab-separated record, or `null` when it does not have enough fields. */
function splitFields(line: string, count: number): string[] | null {
  const fields = line.split('\t');
  if (fields.length < count) return null;
  // Rejoin any overflow into the middle field so a name containing a tab-like
  // sequence cannot shift the trailing flag.
  if (fields.length > count) {
    const head = fields.slice(0, count - 2);
    const tail = fields[fields.length - 1];
    const middle = fields.slice(count - 2, fields.length - 1).join('\t');
    return [...head, middle, tail];
  }
  return fields;
}

/** tmux's way of saying there is nothing running, which is not an error here. */
function meansNoServer(reply: CommandReply): boolean {
  const text = reply.text.join(' ').toLowerCase();
  return text.includes('no server running') || text.includes('error connecting to');
}

/** tmux's way of saying the Session or Window is gone. */
function meansMissingTarget(reply: CommandReply): boolean {
  return reply.text.join(' ').toLowerCase().includes("can't find");
}

/**
 * What the replies of a Batch line, or of a mark read, say about the Pane.
 *
 * The mark is the last reply, and tmux prints it even after the key failed. A
 * line that tmux could not run at all has no mark, only its error.
 */
function deliveryOf(replies: CommandReply[], mark: TmuxRead, refusesCopies: boolean): DeliverResult {
  const last = replies.at(-1);
  const parsed = last?.ok ? parsePaneMark(readLines(mark, last)[0]) : null;
  const read = parsed === null || parsed === 'gone' ? parsed : { ...parsed, refusesCopies };
  if (read === 'gone') return 'gone';
  const refused = replies.find((reply) => !reply.ok);
  if (refused) {
    if (read === null && meansMissingTarget(refused)) return 'gone';
    return { refused: refused.text.join(' ').trim() || 'tmux refused the key' };
  }
  return read ?? { refused: 'tmux did not say which Pane it typed into' };
}

/** What the replies of a verb line, or of an Op read, say. The read is the last reply. */
function verbAnswerOf(replies: CommandReply[], op: TmuxRead): VerbAnswer {
  const last = replies.at(-1);
  const read = last?.ok ? parseSessionOp(readLines(op, last)[0]) : null;
  const refused = replies.find((reply) => !reply.ok);
  const error = refused ? refused.text.join(' ').trim() || 'tmux refused it' : null;
  if (read !== null) return { kind: 'read', ...read, error };
  if (refused && meansMissingTarget(refused)) return { kind: 'gone' };
  return { kind: 'failed', error: error ?? 'tmux did not say what the Session has' };
}

function failure(what: string, reply: CommandReply): TmuxError {
  const detail = reply.text.join(' ').trim() || 'tmux refused it';
  return new TmuxError(`Could not ${what}: ${detail}`, detail);
}
