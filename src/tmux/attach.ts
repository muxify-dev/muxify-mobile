import { silentLog, speakingAs, type Log } from '@/diagnostics/log';
import type { ScrollLog } from '@/diagnostics/scroll-log';
import type { Composer } from '@/composer/composer';
import type { Composers } from '@/composer/composers';
import { type AttachmentFile, type ComposerDestination, type Upload } from '@/composer/types';
import type { Clock, Timer } from '@/lib/clock';
import { describeError } from '@/lib/describe-error';
import { DEFAULT_INTENT, type KeyboardIntent } from '@/domain/keyboard';
import { answerAct, type ActAnswer } from '@/domain/late-run';
import { keyFlow, sameTyping, takesKeys, typingOf, type Typing } from '@/domain/typing';
import { systemClock } from '@/lib/clock';
import type { KeyVerdict } from '@/ssh/host-key';
import { placeOwner, sameOwner, type Host, type Place, type PlaceOwner, type PlaceTab } from '@/storage/records';
import type { HostStore } from '@/storage/store';
import type { SessionId, TopicId } from '@/topics/environment';
import { lastTopic, loadingTopic, settledTopic, topicStartingFrom, type TopicDetail, type TopicRead, type TopicView } from '@/topics/topic-detail';

import { type InputNotice, type Key } from '@/outbox/key-lane';
import type { EntryState, SayDoor } from '@/outbox/entry';
import { outboxOf, type PaneInput } from '@/outbox/outbox';
import { parseSaid } from '@/ssh/host-say';
import type { RequestId } from '@/topics/request';
import { NO_MAKES, stepMakes, typedForNewOf, type MakeEffect, type MakeEvent } from './make-hold';
import { paneToward, type HeldPick } from './held-pick';
import { describeVerb, type Verb, type VerbFate, type VerbWatch } from '@/outbox/verb-lane';

export interface TopicOrigin { id: TopicId; seed: TopicDetail | null }
export interface SessionDestination {
  sessionName: string;
  /** Null is a plain Session pick. An origin explicitly selects that Topic. */
  topic: TopicOrigin | null;
  /**
   * Set when a Topic, or a Session with no Topic, is opened from the Host
   * Screen: its Place, to go back to once the Session is attached. Only for
   * the owner the Attach then holds and this Session; anything else is ignored.
   */
  restore?: Place | null;
}
export interface AttachedTopic { id: TopicId; view: TopicView }

import { createKeyReader, type Landing } from './key-bindings';
import { createScreenKeeper, type OverlaySurface, type ScreenOverlay } from './screen-keeper';
import { createClientSizing, type ClientSizing } from './client-sizing';
import { shellQuote, type PaneColours, type PaneDirection } from './commands';
import {
  openControlConnection,
  type ClosedCause,
  type ControlConnection,
} from './control-connection';
import type { ControlEvent } from './control-protocol';
import {
  reasonForAttachFailure,
  reasonForClosure,
  reasonForConnectFailure,
  type DisconnectReason,
} from './disconnect-reason';
import { actionOf, holds as holdsItsTarget } from '@/domain/pending-action';
import { ended as writeEnded, IDLE, send, type HostWrite } from '@/domain/host-write';
import { ASK_MS, REPORT_MS, replaceAfter, graceEndsAt, nextTryAt, onEnd, retries, retryNow, UP, type Link } from './link-watch';
import {
  createPaneView,
  SelectionCaptureFailed,
  type PaneSurface,
  type PaneView,
  type PaneReader,
  type PaneViewEvents,
  type ScrollPosition,
} from './pane-view';
import type { Extent } from './pane-layout';
import { createPaneVisit } from './pane-visit';
import { createTopologyStore, EMPTY_TOPOLOGY, shownPanes, windowGrid, windowShape, type Topology, type TopologyStore } from './topology';
import type { TmuxTransport } from './transport';
import { sameGrid, TmuxClient, type Grid, type Session, type Window } from './tmux-client';

/**
 * One live Connection to a Host, as Attach needs it.
 *
 * The transport seam, plus the one thing a Connection knows that a transport
 * does not: which key the Host presented. The SSH adapter is `sshConnection`;
 * the control-mode harness supplies a local process instead, and the unit
 * tests a fake.
 */
export interface HostConnection {
  transport: TmuxTransport;
  upload?: Upload;
  fingerprint: string;
  verdict: KeyVerdict;
  /** The Attach saved the new Fingerprint. The shared Connection can start its Host Server now. */
  hostKeyAccepted?(): void;
  /** Gives the Connection back. Others on the same Host may still use it. */
  close(): Promise<void>;
  /** Closes the Connection for everyone, so the next one is new. Else as close. */
  discard?(): Promise<void>;
  /**
   * Runs `check` when something else on the Connection finds it slow. The
   * Attach decides what that means. Answers a function that stops it.
   */
  suspected?(check: () => void): () => void;
}

/**
 * How far a first connect has gone, for the Connection Screen's step list.
 * The SSH steps come from the Connection; `attaching` is the Attach's own.
 */
export type ConnectStep = 'connecting' | 'checking-host-key' | 'signing-in' | 'attaching';

/**
 * Opens one. Where the SSH library lives, and the one thing tests replace.
 * `progress` hears the SSH steps when this opens a new link, and nothing when
 * it gives back one that is already open.
 */
export type OpenConnection = (host: Host, progress?: (step: ConnectStep) => void) => Promise<HostConnection>;

/** What the app is doing, as React Native reports it. */
export type LifecyclePhase = 'active' | 'inactive' | 'background';

/**
 * A Pane view's read while no Connection is there. The status Banner already
 * says that, so it is not a line of trouble.
 */
/** What the person reads when the tmux read for a Selection fails. */
export const SELECTION_READ_FAILED = 'Could not read the Pane to select text';

class NoConnection extends Error {
  constructor() {
    super('the Connection has gone');
  }
}

export type AttachPhase =
  | { kind: 'connecting' }
  | { kind: 'connected' }
  /** A reconnect the foreground check asked for. */
  | { kind: 'restoring' }
  /** A reconnect a lost transport asked for. */
  | { kind: 'reconnecting' }
  | { kind: 'disconnected'; reason: DisconnectReason }
  | { kind: 'closed' };

/** What a probe found the Connection to be. See askTmux. */
type Probed = 'cancelled' | 'open' | 'silent' | 'busy' | 'closed';
export const BUSY = 'Waiting for tmux to answer.';

/** The parts of the state that belong to the active Pane. See paneFacts. */
type PaneFacts = Pick<AttachState, 'scrolled' | 'mouseTracking' | 'rowInSight' | 'alternate'>;

/** An `%exit` this soon after a binding comes from the binding. */
const BINDING_EXIT_MS = 1000;

/** A Pane no view has said anything about. */
const UNREAD_PANE: PaneFacts = { scrolled: null, mouseTracking: false, rowInSight: null, alternate: false };

/** A command that failed with nobody waiting on it: tmux's words, and when it failed (the Clock's time). */
export interface Trouble {
  text: string;
  at: number;
  /**
   * The words report a lost action and go by themselves, as a Note: a failed
   * read for a Selection. Closing one does not keep the same words away.
   */
  note?: boolean;
}

/** Everything the Terminal Screen, the Host Screen and the Hosts list draw. */
export interface AttachState {
  /** The open continues off screen until tmux has answered. A visible Pane can paint first. */
  openingSince?: number;
  phase: AttachPhase;
  /** Whether keys reach the active Pane now. See typingOf. */
  typing: Typing;
  /**
   * Whether the user wants the system keyboard up. Only a user act changes it
   * (see setKeyboard), after the open has settled it (see settleOpen), so it
   * survives a split, a Pane change, a Composer and a trip to the Host Screen
   * and back. See keyboardTarget for what holds it.
   */
  keyboard: KeyboardIntent;
  /** How far the current connect has gone. `attaching` once the Connection is open. */
  step: ConnectStep;
  /**
   * The Panes whose Surface on screen this Attach has painted.
   *
   * A Pane leaves the set when its Surface goes or is replaced, because a new
   * Surface is blank. A reconnect keeps the set, as it keeps the Surfaces and
   * the content on them. The Terminal Screen shows no Surface until its Pane
   * is here.
   */
  painted: ReadonlySet<string>;
  /** Whether this Attach has painted any Pane yet: the Cover keeps content only after it has. */
  paintedOnce: boolean;
  /** What the Link Watch says of the link. The notice of a lost link comes from `linkNotice` over this. */
  link: Link;
  /** Which Session is attached, held once and published from here. */
  sessionName: string;
  /**
   * tmux's id of that Session (`$3`), or null until tmux names it after an
   * attach or a switch. A screen that finds the Session in a Listing matches
   * this, so a rename on the Mac does not lose it.
   */
  sessionId: string | null;
  topic: AttachedTopic | null;
  fingerprint: string;
  /**
   * Whether the Host's key is not the one last seen, and the user has not
   * accepted it. Typing stays closed while it is true; see acceptHostKey.
   *
   * A flag rather than a record: the Host's name is on the Attach and the key
   * it presented is the `fingerprint` beside this, so anything else here would
   * be the same two values written down twice.
   */
  keyChanged: boolean;
  topology: Topology;
  heldPick: HeldPick | null;
  pickFailure: { text: string; at: number } | null;
  /**
   * Whether this Connection has read its Topology and gone to the Place. Until
   * then the active Pane can still move as part of the attach or the reconnect,
   * not as a switch.
   */
  arrived: boolean;
  /** The Host's Sessions as of the last `%sessions-changed`, or null unread. */
  sessions: Session[] | null;
  /** Captured Pane text by target, filled in behind an already-open sheet. */
  previews: Map<string, string[]>;
  /**
   * The last thing that went wrong that nobody was waiting on, until the user
   * closes it or the Connection ends. The same words again keep their time.
   */
  trouble: Trouble | null;
  /** What a Temporary Client shows over the Panes, such as copy mode or a menu, or null. */
  overlay: ScreenOverlay | null;
  /** Whether the active Pane should fill the Window on its own. */
  zoomed: boolean;
  /** The grid the Client is sized to; the slot of a Surface spanning the Window takes its rows from it. */
  grid: Grid | null;
  /**
   * How far back the active Pane is being viewed, or null at the live bottom.
   *
   * Only the active Pane's: the others are on screen but nobody is driving
   * them, and an indicator per Pane says otherwise.
   */
  scrolled: ScrollPosition | null;
  olderUnavailable?: boolean;
  /** Whether the application in the active Pane is listening for the mouse. */
  mouseTracking: boolean;
  /**
   * What the user typed for each split or New Window that tmux has not
   * answered, oldest tap first, as the Placeholder of its Pane shows it.
   */
  typedForNew: readonly string[];
  /** The tap whose loading Pane is in front and takes the keys, or null when a real Pane is in front. */
  frontMake: number | null;
  /** Whether a real Pane stays in front while taps wait. */
  staysOnPane: boolean;
  /** Whether a swipe ahead from what is in front goes to a loading Pane. */
  makeAhead: boolean;
  /**
   * The row of the active Pane the keyboard must not cover, or null before it
   * has been read. The cursor's, or the last row of a full-screen program.
   *
   * What the screen slides the Window by when the keyboard covers part of it;
   * see windowSlide. The active Pane's only, for the same reason as the
   * Scrollback position: one Window, one place being typed into.
   */
  rowInSight: number | null;
  /** Whether the active Pane uses the alternate screen. */
  alternate: boolean;
  /**
   * Input notices for all Panes, including those in other Windows. Only a
   * Composer message can wait for the user to decide.
   */
  input: InputNotice[];
}

/** A Phone Tab the Web View shows, under the token showTab gave it. */
export interface ShownTab {
  token: number;
  tab: PlaceTab;
}

/**
 * How old a typed key can be and still go to its Pane after a break without a
 * question. A start value: long enough for one reconnect, short enough that
 * the user still knows what was typed.
 */
const INPUT_TTL_MS = 30_000;

/** What the Key Row's ⌘v delivers: the clipboard's text, or its image as a staged file. */
export type Paste = { kind: 'text'; text: string } | { kind: 'image'; file: AttachmentFile };

/** How a split or New Window ended. `behind`: its loading Pane was not in front. */
export type OnFate = (fate: VerbFate, behind?: true) => void;

export interface Attach {
  readonly hostId: string;
  readonly hostName: string;
  readonly composer: Composer;
  state(): AttachState;
  /** Called on every change, and once with the current state on subscribing. */
  subscribe(listener: (state: AttachState) => void): () => void;
  /** Text that a tmux screen on the phone copied, for the clipboard. */
  onCopied(listener: (text: string) => void): () => void;

  // The verbs the Options menu, the Key Row and the sheets need. Each
  // re-applies the Zoom preference and refreshes the Topology itself.
  switchSession(destination: SessionDestination): Promise<void>;
  /**
   * A screen shows the Topic: its header, the Title Sheet or both. While one
   * does, the Attach holds a `topic` subscription on the Host Server and
   * draws each push. Answers the way to stop showing it, which ends the
   * subscription when no other screen shows the Topic.
   */
  showTopic(): () => void;
  /** Follows the Topic again with a new subscription: the Title Sheet's Retry. */
  refreshTopic(): void;
  /**
   * The Terminal Screen came into focus: Unread on visit for the Panes it
   * shows, once the Session is attached, and for each Pane that shows later
   * while it keeps focus. Returns the call that says it lost focus.
   */
  terminalFocused(): () => void;
  /**
   * Whether the Terminal Screen shows the active Pane in its Chat View. The
   * Chat View takes the Surfaces' place and shows that Pane alone, so Unread
   * on visit reads only it, and reads the others when the Terminal View is back.
   */
  chatViewShown(shown: boolean): void;
  /**
   * The Host moved a Session, which had the name `from`, into a Topic. When
   * it is the Session the Attach is on, the Attach holds that Topic from now
   * on, as if the Topic had been opened on it. The Session is known by tmux's
   * id, or by `from` while the Attach is not connected.
   */
  movedIntoTopic(session: SessionId, from: string, topic: TopicId): void;
  cancelPick(): void;
  selectWindow(id: string, afterWait?: () => void): Promise<ActAnswer>;
  /**
   * Optimistic: moves the Pane here first and puts it back if refused.
   * Only 'now' moves the Pane. A swipe springs back for every other answer.
   */
  selectPane(paneId: string, afterWait?: () => void): ActAnswer | 'nothing';
  /**
   * Moves over the loading Panes: `back` towards the Pane that was split,
   * `ahead` to the next loading Pane. False when there is none that way.
   */
  swipeMake(to: 'back' | 'ahead'): boolean;
  /** Brings the loading Pane of a tap to the front. */
  showMake(tap: number): void;
  /** The Pane beside the active one. tmux finds it, and wraps at the edge. */
  selectPaneToward(direction: PaneDirection): void;
  /**
   * Splits the active Pane. The promise ends when tmux answers, or when the
   * Connection breaks first; `onFate` hears how the verb really ended, once,
   * also when that is later, and says `dropped` for a verb that the Attach
   * closed on.
   */
  split(direction: 'right' | 'down', onFate?: OnFate, watch?: VerbWatch): Promise<void>;
  newWindow(onFate?: OnFate, watch?: VerbWatch): Promise<void>;
  /** The user raised or dismissed the keyboard: the Keyboard key, a tap on the Pane. */
  setKeyboard(intent: KeyboardIntent): void;
  /**
   * What the first feed of the opened Session says the user wants. It changes
   * the intent only while it is still `onOpen`: a user act that came first wins.
   */
  settleOpen(intent: 'up' | 'down'): void;
  /**
   * The physical keyboard that the active Pane held the keyboard for is no
   * longer in use, so the system keyboard is the user's now: the intent
   * becomes `up`. Only while Typing is open and the Terminal Screen is in
   * focus, which is all the Attach can see of "the Pane holds the keyboard".
   * See ADR 0039.
   */
  physicalKeyboardLeft(): void;
  setZoom(on: boolean): void;
  /** Fills in the previews for a sheet that is already open. */
  capturePreviews(targets: string[]): void;
  /** The active Pane's text, for the clipboard. Rejects with no Pane or no Connection. */
  capturePaneText(): Promise<string>;
  /**
   * Pastes into the active Pane and presses nothing after it: a paste is not
   * a send. An image goes up to the Host first, and its path is what is pasted.
   * The paste goes into the Pane's Outbox Lane, after the keys typed before it.
   *
   * `runLines` is asked when the text has a line break and the program in the
   * Pane did not ask for bracketed paste, because that program takes each
   * line break as an Enter. Nothing is pasted when it answers false.
   */
  paste(content: Paste, runLines: () => Promise<boolean>): Promise<void>;
  /**
   * What ⌘K does in a terminal: the active Pane's screen and its Scrollback
   * go, and the program draws itself again. It goes into the active Pane's
   * Lane like a key, so it waits for a Connection like one.
   */
  clearPane(): void;
  /** Re-reads the Host's Session list, which no notification describes. */
  refreshSessions(): void;
  /** Reads the Topology again. For a sheet correcting itself behind its own back. */
  refreshTopology(): void;
  /** The user closing the Event that tells of the trouble. The same words do not come back on this Connection; other words do. */
  dismissTrouble(): void;
  /** The user asking for another go, from a disconnected phase. */
  reconnect(): void;
  /** The user accepting the key the Host presented: it is remembered, and Typing opens. */
  acceptHostKey(): Promise<void>;
  /**
   * The action on a Composer message held for the Pane.
   */
  heldInput(paneId: string, action: 'send' | 'compose' | 'discard'): boolean;
  /**
   * What the user decided about a Pane's discarded keys: dismiss the notice,
   * or move the Draft of the message among them into the active Pane's
   * Draft. That Draft can be of a Pane that is gone, which the user cannot
   * open. False when nothing was moved.
   */
  discardedInput(paneId: string, action: 'dismiss' | 'compose'): boolean;

  // The Web View's Browser Tab, which the Place keeps.
  /** The Web View shows this Tab now. Answers the token for the other two. */
  showTab(tab: PlaceTab): number;
  /** Where the page is now. Does nothing for a stale token. */
  updateTab(token: number, at: Pick<PlaceTab, 'page' | 'scrollY'>): void;
  /**
   * The Web View has gone: the user chose the Pane under it. Does nothing for
   * a stale token: another Tab was shown since, or the owner changed.
   */
  leaveTab(token: number): void;

  // Per-Pane, for the views the screen puts Surfaces into.
  view(paneId: string): PaneView;
  /**
   * A Surface for a Pane came or went, and if it came, the grid it has
   * already reported, if it has.
   *
   * Both at once, because a Surface says its grid once per size and the
   * screen may be introducing an Attach to a Surface that said it long ago:
   * the Attach this screen belonged to was replaced under a Surface that did
   * not move. Told separately, the second Attach would wait for a report the
   * first one had.
   */
  surfaceForPane(paneId: string, surface: PaneSurface | null, grid?: Grid | null): void;
  /** The Surface of the overlay with this id is as large as its terminal, or is gone. */
  overlaySurface(id: number, surface: OverlaySurface | null): void;
  /** A Pane's Surface reported its grid. */
  paneGridReported(paneId: string, grid: Grid): void;

  // The facts the screen and the root feed it.
  windowGridReported(grid: Grid, surface: Extent): void;
  containerLaidOut(container: Extent): void;
  spanningSurface(present: boolean): void;
  /** A Surface said how big one cell is. See ClientSizing. */
  cellReported(cell: Extent): void;
  sheetPresented(open: boolean): void;
  lifecycleChanged(phase: LifecyclePhase): void;
  /** The Theme in use changed. Every Pane of the Session is told its new colours. */
  coloursChanged(colours: PaneColours): void;
  /** Whether the prefix and the bound keys go through the Host's tmux key tables. Off until this says so. */
  keyBindingsChanged(on: boolean): void;

  /** Ends it on purpose. Nothing fires afterwards. */
  close(): Promise<void>;
}

export interface AttachOptions {
  tappedAt?: number;
  recordSessionVisit?: (host: Host, session: string) => void;
  host: Host;
  destination: SessionDestination;
  /**
   * Holds a `topic` subscription on the Host's Host Server until the answer
   * is called, and hears each push as a read. See `followTopic`.
   */
  followTopic?: (hostId: string, topicId: TopicId, onRead: (read: TopicRead) => void) => () => void;
  /**
   * Unread on visit: makes the Agents in these Panes read, as the Mac does
   * when it shows them. Fire and forget: it shows nothing, and answers only
   * whether it sent the read. See `markPanesRead`.
   */
  markPanesRead?: (hostId: string, panes: readonly string[]) => boolean;
  /**
   * Hears each change of the Host's Host Server, so that a visit
   * `markPanesRead` had no Host Server for is sent once one starts. Answers
   * the way to stop hearing.
   */
  onHostServerChange?: (hostId: string, changed: () => void) => () => void;
  /** The Zoom preference this Session is opened with. */
  zoomed: boolean;
  /** Set when the phone made the Pane it opens on: the keyboard starts up. Else it starts `onOpen`. */
  keyboard?: KeyboardIntent;
  /** The Theme's colours, for the Panes to report. Null reports nothing until coloursChanged. */
  colours?: PaneColours | null;
  /** Whether the bound keys go through the Host's tmux key tables, until keyBindingsChanged says otherwise. */
  keyBindings?: boolean;
  openConnection: OpenConnection;
  /** The Host door that the say Lane of the Host's Outbox sends a Say through. Without it, the Attach cannot say to an Agent. */
  sayDoor?: SayDoor;
  store: HostStore;
  /** Holds the Host's Composer, whose Drafts outlive this Attach. */
  composers: Composers;
  clock?: Clock;
  /** Where the Attach says what it did. Silent when nobody asked. */
  log?: Log;
  /** Where the Panes say how their Scrollback moved. Off when nobody asked. */
  scrollLog?: ScrollLog;
}

/**
 * One Session, attached.
 *
 * Owns the SSH Connection, the trust-on-first-use verdict, the Control
 * Connection, the Client, the Client's size, the Topology store, the Session
 * name, the Zoom preference and one Pane view per Pane. Publishes all of it
 * through one subscription, takes facts and verbs, and ends with one
 * `close()` after which nothing fires.
 *
 * **It outlives the Terminal Screen.** The screen subscribes on mount and
 * unsubscribes on unmount and starts and stops nothing; going Home leaves the
 * Session attached and coming back repaints it from a fresh capture. What
 * ends an Attach is the user disconnecting, another Session being opened, or
 * a transport that was lost and could not be restored. See ADR 0007.
 *
 * **The order of an Attach is a property of this module.** Connect, read the
 * key verdict, open the Control Connection with no PTY, make the Client and
 * the Topology store, *size first*, apply Zoom, read the Topology, read the
 * Session list. Size first because the capture that follows must be of a Pane
 * the size of the Surface; that used to be a comment above five lines in a
 * component. The Attach never waits for a Surface: a Place's Web View can be
 * on screen with no Terminal Screen under it. Until a Surface reports a grid
 * that has stopped moving, the Client says no size, and tmux leaves the Window
 * at the size it has.
 *
 * **Cancellation is one number.** Every async step remembers the generation it
 * began in and does nothing if the Attach has been closed or replaced since.
 * That is the whole of what twenty `disposed` checks and a `background()` sink
 * used to do, and it is what makes "nothing fires after `close()`" a test
 * rather than a hope.
 *
 * **A reconnect keeps the screen.** Each Pane view releases its reader.
 * A new Client gets the last stable grid and the Zoom preference. Only a
 * matching server, Session and Pane can give a kept view its next reader.
 */
export function openAttach(options: AttachOptions): Attach {
  const { openConnection, store } = options;
  /** The Host record, read again on every connect. See connect. */
  let host = options.host;
  const clock = options.clock ?? systemClock;
  const log = options.log ?? silentLog;
  const say = speakingAs(log, 'attach');

  /**
   * Which Connection is current.
   *
   * Bumped by `close()` and by every replacement. An async step that began in
   * an earlier generation has nothing left to tell and nobody to tell it to.
   */
  let generation = 0;
  let closed = false;
  /** Whether the app is in the background, which gates every read and write. */
  let suspended = false;

  let connection: HostConnection | null = null;
  let control: ControlConnection | null = null;
  /** A foreground check replaces a probe that started before suspension. */
  let probe: { control: ControlConnection; stop: () => void } | null = null;
  let failedAttachments = 0;
  let client: TmuxClient | null = null;
  let topology: TopologyStore | null = null;
  let currentSessionId: string | null = null;
  let lastSessionId: string | null = null;

  function canType(): boolean {
    return !state.keyChanged && !switchHolds() && takesKeys(state.typing);
  }

  // The keyboard can deliver its last keys after the server stops. The Lane
  // checks the Pane mark on reconnect and counts keys lost with the old Pane.
  function takesSurfaceKey(): boolean {
    return !state.keyChanged && !switchHolds() && (takesKeys(state.typing) || state.phase.kind === 'disconnected');
  }

  /**
   * What a paste needs from the Connection in force now, before it goes into
   * the Outbox: an upload to the Host, and what the program in the Pane asked
   * for. The Composer's Send and the Key Row's ⌘v both use this.
   *
   * `kept` ends each refusal with what became of the caller's text.
   */
  function openDelivery(kept: string) {
    const mine = generation;
    const current = client;
    const link = connection;
    if (!current) throw new Error(`The Connection changed.${kept}`);
    const check = () => {
      if (stale(mine) || suspended || client !== current || state.typing.kind !== 'open') {
        throw new Error(`The Connection changed.${kept}`);
      }
    };
    check();
    const upload: Upload = (file, signal, progress) => {
      check();
      if (!link?.upload) throw new Error('This Connection cannot upload attachments.');
      return link.upload(file, signal, progress);
    };
    return {
      upload,
      /** Throws when the Connection is not the one in force: a Say is only put into the Outbox then. */
      check,
      paneState: (paneId: string) => current.paneState(paneId),
    };
  }

  // The Lane of the Draft's Pane sends the message from Send on: it keeps it
  // through a break, and the guard in tmux refuses a copy. The Draft keeps
  // the text until the Lane settles it.
  const { composer, leave: leaveComposer } = options.composers.join(host.id, (paneId) => ({
    upload: (file, signal, progress) => openDelivery(' Draft kept.').upload(file, signal, progress),
    deliver: (text, id) => {
      if (!canType()) throw new Error('The Connection changed. Draft kept.');
      say(`sending a message to ${paneId} (${text.length} characters)`);
      lanes.keys(paneId).paste(text, id);
    },
    say: (message, request, onEnd) => {
      say(`saying a message to the Agent of ${paneId} (${message.text.length} characters)`);
      // A lost link that the Link Watch tries again is no reason to refuse: the Say waits in its Lane for it (R10).
      if (keyFlow(state.typing) === 'now') openDelivery('').check();
      else if (!canType()) throw new Error('The Connection changed.');
      if (!options.sayDoor) throw new Error('This Connection cannot send to the Agent');
      // The say Lane of the Host's Outbox keeps it from here: it outlives this Attach, and the background does not cancel it.
      const entry = outboxOf(host).put({
        kind: 'say', target: message.conversation, say: { ...message, request: request as RequestId }, via: options.sayDoor,
      });
      const heard = (state: EntryState) => {
        if (state.kind === 'confirmed') onEnd({ kind: 'took', index: parseSaid(state.answer) });
        else if (state.kind === 'refused') onEnd({ kind: 'refused', reason: state.reason });
        else if (state.kind === 'in-doubt') onEnd({ kind: 'in-doubt', reason: state.reason });
      };
      outboxOf(host).onChange(entry, heard);
      heard(outboxOf(host).view(entry));
    },
  }));

  /**
   * The Link Watch's decisions, run here: when the next try is due, and when the
   * Grace Time ends so that the screen draws again. A Connection that never
   * opened has no link to watch, and stops at its first failure.
   */
  let link: Link = UP;
  let everConnected = false;
  let retryTimer: Timer | null = null;
  let graceTimer: Timer | null = null;
  function stopWatching(): void {
    if (retryTimer !== null) clock.cancel(retryTimer);
    if (graceTimer !== null) clock.cancel(graceTimer);
    retryTimer = null;
    graceTimer = null;
  }

  const views = new Map<string, PaneView>();
  /**
   * What the screen has put on screen for each Pane: its Surface, and the last
   * grid that Surface reported.
   *
   * A new view needs both. Both halves or neither: a view given
   * a Surface and never told a grid is a view that waits forever, which is the
   * same bug the Pane view was deepened to close — only one level up.
   */
  const onScreen = new Map<string, { surface: PaneSurface; grid: Grid | null }>();
  /**
   * Panes whose output arrived with no view to take it, once each.
   *
   * Only Panes of the Window on screen are worth a line: tmux pushes output
   * for every Pane in the Session, and the ones in other Windows have no view
   * on purpose. One that is on screen and has none is a Pane going blank.
   */
  const unheard = new Set<string>();

  const listeners = new Set<(state: AttachState) => void>();
  const copyListeners = new Set<(text: string) => void>();
  let state: AttachState = {
    phase: { kind: 'connecting' },
    typing: { kind: 'waiting', for: 'connecting' },
    keyboard: options.keyboard ?? DEFAULT_INTENT,
    step: 'connecting',
    painted: new Set(),
    openingSince: options.tappedAt,
    paintedOnce: false,
    link: UP,
    sessionName: options.destination.sessionName,
    sessionId: null,
    topic: options.destination.topic ? { id: options.destination.topic.id, view: topicStartingFrom(options.destination.topic.seed) } : null,
    fingerprint: '',
    keyChanged: false,
    topology: EMPTY_TOPOLOGY,
    heldPick: null,
    pickFailure: null,
    arrived: false,
    sessions: null,
    previews: new Map(),
    trouble: null,
    zoomed: options.zoomed,
    grid: null,
    scrolled: null,
    mouseTracking: false,
    typedForNew: [],
    frontMake: null,
    staysOnPane: false,
    makeAhead: false,
    rowInSight: null,
    overlay: null,
    alternate: false,
    input: [],
  };

  const lanes = outboxOf(host).attach({
    clock,
    now: () => clock.now(),
    ttlMs: INPUT_TTL_MS,
    onNotices: (input) => change({ input }),
    onMessage: (paneId, id, fate) => {
      say(`the message to ${paneId} is ${fate.kind}`);
      composer.settle(paneId, id, fate);
    },
    // A Surface that shows the Scrollback shows lines that are gone now.
    onCleared: (paneId) => views.get(paneId)?.jumpToLatest(),
    onBound: bindingEnded,
    say: speakingAs(log, 'outbox'),
    sayVerb: speakingAs(log, 'verbs'),
    onRefused: raiseTrouble,
    split: () => {
      const from = makes.holds.find((hold) => hold.kind === 'open')?.from;
      // The Pane the user split, which need not be the active one now. In another Window the Session's active Pane is all there is.
      return { zoomed: state.zoomed, pane: state.topology.panes.some((pane) => pane.id === from) ? from : undefined };
    },
  });

  /**
   * The keys typed since each split or New Window was tapped, until it ends.
   * See make-hold.ts. Beside the Outbox because it ends in one, and beside the
   * Verb guard because that is what ends it.
   */
  let makes = NO_MAKES;
  let taps = 0;
  /** What to tell about a verb that made a Pane the Topology does not list yet, so the Placeholder goes in the frame that the Pane comes. */
  const madeButUnlisted = new Map<string, () => void>();

  function holding(event: MakeEvent): void {
    const next = stepMakes(makes, event);
    makes = next.makes;
    const typedForNew = typedForNewOf(makes.holds);
    const makeAhead = canLookAhead();
    if (typedForNew.join('\0') !== state.typedForNew.join('\0') || typedForNew.length !== state.typedForNew.length ||
      makes.front !== state.frontMake || makeAhead !== state.makeAhead || (makes.stay !== null) !== state.staysOnPane) {
      change({ typedForNew, frontMake: makes.front, makeAhead, staysOnPane: makes.stay !== null });
    }
    for (const effect of next.effects) runHold(effect);
  }

  function canLookAhead(): boolean {
    const active = state.topology.activePane?.id;
    return active !== undefined && stepMakes(makes, { kind: 'swiped', to: 'ahead', active }).makes !== makes;
  }

  /**
   * tmux made a Pane and went to it, and the user looks at another. The
   * command goes out in the same turn as tmux's answer, before any read of the
   * Topology that follows, so no read shows the new Pane as the active one.
   */
  function stayOn(paneId: string): void {
    if (!client || !state.topology.panes.some((pane) => pane.id === paneId)) return;
    const mine = generation;
    say(`staying on ${paneId}`);
    expectFocus({ kind: 'window-pane-changed', window: state.topology.activeWindow?.id ?? '', pane: paneId });
    client.selectPaneId(paneId).catch((error: unknown) => {
      if (stale(mine)) return;
      raiseTrouble(describeError(error));
      background(mine, async () => { await topology?.refresh(); });
    });
  }

  function runHold(effect: MakeEffect): void {
    if (effect.kind === 'stay') return stayOn(effect.paneId);
    if (effect.kind === 'send') {
      say(`${effect.keys.length} keys typed while the Pane was made go to ${effect.paneId}`);
      for (const key of effect.keys) route(key, effect.paneId);
      return;
    }
    say(`${effect.keys.length} keys typed for a Pane that was not made wait in ${effect.paneId}`);
    lanes.park(effect.paneId, effect.keys);
  }

  const sizing: ClientSizing = createClientSizing(async (grid) => {
    const current = client;
    // Thrown, not shrugged off: the sizing module must not record a size it
    // never sent, or it will skip the next request for the same one.
    if (!current || state.keyChanged) throw new Error('no Client to resize');
    await current.resizeClient(grid);
  }, { clock, onSettled: (grid) => change({ grid }), log });

  function publish(): void {
    for (const listener of [...listeners]) listener(state);
  }

  /** The trouble the user closed. Background reads fail again and again with the same words, which must not bring it back. */
  let closedTrouble: string | null = null;

  function raiseTrouble(text: string, note = false): void {
    if (note) {
      change({ trouble: { text, at: clock.now(), note } });
      return;
    }
    if (text === state.trouble?.text || text === closedTrouble) return;
    closedTrouble = null;
    change({ trouble: { text, at: clock.now() } });
  }

  /** A new Connection or the end of one: no command on it has failed yet, so nothing is closed either. */
  function noTrouble(): Pick<AttachState, 'trouble'> {
    closedTrouble = null;
    return { trouble: null };
  }

  function change(over: Partial<AttachState>): void {
    if (closed && over.phase?.kind !== 'closed') return;
    noteChange(over);
    // The id rides on the next published state, so taking it adds no publish of its own.
    const next = { ...state, ...over, sessionId: currentSessionId };
    const typing = typingOf({ phase: next.phase, switching: switchHolds(), keyChanged: next.keyChanged });
    if (next.paintedOnce || next.arrived || typing.kind === 'stopped' || next.keyChanged) next.openingSince = undefined;
    const retyped = !sameTyping(typing, state.typing);
    state = retyped ? { ...next, typing } : next;
    if (retyped) {
      say(`typing ${typing.kind}${typing.kind === 'waiting' ? ` for ${typing.for}` : ''}`);
      showCursors();
    }
    publish();
    notePlace();
    visitShownPanes();
  }

  /** Whether the view of `paneId` may draw a cursor: the active Pane, while Typing is open. */
  function cursorWanted(paneId: string, activeId = state.topology.activePane?.id): boolean {
    return state.typing.kind === 'open' && paneId === activeId;
  }

  function showCursors(): void {
    for (const [id, view] of views) view.setCursor(cursorWanted(id));
  }

  /** The state change for a Pane whose Surface was painted, or became blank. */
  function paintedChange(paneId: string, painted: boolean): Partial<AttachState> {
    if (state.painted.has(paneId) === painted) return {};
    const next = new Set(state.painted);
    if (painted) next.add(paneId);
    else next.delete(paneId);
    return painted ? { painted: next, paintedOnce: true } : { painted: next };
  }

  /**
   * The facts a subscriber would notice, written down as they change.
   *
   * Not every field: the row in sight and the Scrollback position move with
   * every burst of output, and a Log full of them is a Log with nothing else
   * left in it.
   */
  function noteChange(over: Partial<AttachState>): void {
    if (over.phase && over.phase.kind !== state.phase.kind) {
      say(
        over.phase.kind === 'disconnected'
          ? `phase disconnected: ${over.phase.reason.kind} — ${over.phase.reason.detail}`
          : `phase ${over.phase.kind}`,
      );
    }
    if (over.sessionName !== undefined && over.sessionName !== state.sessionName) {
      say(`Session is now ${over.sessionName}`);
    }
    if (over.trouble && over.trouble.text !== state.trouble?.text) say(`trouble: ${over.trouble.text}`);
    if (over.grid && !sameGrid(over.grid, state.grid)) {
      say(`Client grid ${over.grid.cols}x${over.grid.rows}`);
    }
    if (over.mouseTracking !== undefined && over.mouseTracking !== state.mouseTracking) {
      say(`mouse tracking ${over.mouseTracking ? 'on' : 'off'} in the active Pane`);
    }
    if (over.zoomed !== undefined && over.zoomed !== state.zoomed) {
      say(`Zoom preference ${over.zoomed ? 'on' : 'off'}`);
    }
    if (over.keyChanged && !state.keyChanged) say('the Host presented a different key');
  }

  /** True when this step began before the current Connection. */
  function stale(mine: number): boolean {
    return closed || mine !== generation;
  }

  /**
   * Runs something nobody is waiting on, and owns how it can fail.
   *
   * Every one of these is a round trip started and then stopped caring about,
   * and a Control Command rejects when the channel is gone — that is the
   * contract. Once closed or replaced there is nothing left to tell, so it is
   * dropped. While the Attach is up, a command that failed is worth the same
   * quiet line as one typed into a Pane that has gone.
   */
  function background(mine: number, work: () => Promise<unknown>): void {
    void work().catch((error: unknown) => {
      if (stale(mine)) return;
      raiseTrouble(describeError(error));
    });
  }

  // ---------------------------------------------------------------- Pane views

  /**
   * What each view last said about its Pane, for every Pane and not only the
   * active one.
   *
   * The state holds these facts for the active Pane. A view says each one when
   * it changes and not again when its Pane becomes the active one, so the
   * state takes them from here when the active Pane changes. Without this, a
   * Pane picked after one that listens for the mouse kept the mouse layer.
   */
  const paneFacts = new Map<string, PaneFacts>();

  function paneSaid(mine: number, paneId: string, fact: Partial<PaneFacts>): void {
    if (stale(mine)) return;
    paneFacts.set(paneId, { ...(paneFacts.get(paneId) ?? UNREAD_PANE), ...fact });
    if (paneId === state.topology.activePane?.id) change(fact);
  }

  /**
   * Where the keys typed for the Pane in use go.
   *
   * While a loading Pane is in front, into its make hold: they are for the
   * Pane that does not exist yet. Otherwise to `addressed`, a Pane that the
   * caller names.
   */
  function typedKey(key: Key, addressed: string): void {
    if (makes.front !== null) holding({ kind: 'typed', key, at: clock.now() });
    else route(key, addressed);
  }

  const keyReader = createKeyReader();
  let keyBindings = options.keyBindings ?? false;
  /** The keys typed while a binding runs. They are for the Pane that it leaves active, which only tmux knows. */
  let following: Key[] | null = null;
  /** When the last binding ended. tmux can answer its last read just before the `%exit` of a detach. */
  let boundAt = -Infinity;
  /** The Pane that a binding left active, until the Topology has it. `from` is the active Pane it had at that time. */
  let landed: { readonly paneId: string; readonly from: string | undefined } | null = null;

  let keyTablesRead = false;
  const keeper = createScreenKeeper({
    clock,
    say,
    open: (command, events) => {
      if (!client || !connection) return Promise.reject(new NoConnection());
      return client.openScreen(connection.transport, command, Math.random().toString(36).slice(2, 10), host.tmuxExecutablePath, events);
    },
    inMode: async () => (client ? client.inMode() : null),
    scrollMode: async (lines) => client?.scrollMode(lines),
    show: (overlay) => change({ overlay }),
    giveBack: (keys) => {
      for (const key of keys) route(key, activePaneId() ?? '');
    },
    refuse: (text) => raiseTrouble(text, true),
    chose: (session) => {
      if (session === state.sessionName) return;
      say(`a list of tmux went to ${session}; the phone follows`);
      background(generation, () => attach.switchSession({ sessionName: session, topic: null }));
    },
    copied: (text) => {
      for (const listener of copyListeners) listener(text);
    },
  });

  function followMode(): void {
    if (keyTablesRead) void keeper.follow();
  }

  /** Gives a key to tmux when the Host's key tables bind it, and to the program in the Pane when they do not. */
  function route(key: Key, paneId: string): void {
    if (following !== null) {
      following.push(key);
      return;
    }
    if (keeper.type(key)) return;
    const lane = lanes.keys(paneId);
    if (!keyBindings || !client) return replay(lane, key);
    const reading = keyReader.read(key, paneId, clock.now());
    switch (reading.kind) {
      case 'plain':
        return replay(lane, key);
      case 'waits':
        // tmux does not say when a binding changes. The answer comes before a human types the next key.
        return readKeyTables();
      case 'screen':
        return keeper.start(reading.command);
      case 'binding':
        say(`a tmux binding runs in ${paneId}`);
        following = [];
        lane.bind(reading.keys);
    }
  }

  function bindingEnded(paneId: string, landing: Landing | null): void {
    boundAt = clock.now();
    const active = state.topology.activePane?.id;
    if (landing && landing.paneId !== active) landed = { paneId: landing.paneId, from: active };
    // Before the keys that waited, which are for the mode.
    if (landing?.inMode && !keeper.isOpen()) keeper.start('');
    releaseFollowing(landing?.paneId ?? paneId);
  }

  function releaseFollowing(paneId: string): void {
    const keys = following ?? [];
    following = null;
    for (const key of keys) route(key, paneId);
  }

  function readKeyTables(): void {
    const current = client;
    if (!keyBindings || !current) return;
    background(generation, async () => {
      const tables = await current.keyTables();
      if (current !== client) return;
      if (tables) {
        keyReader.load(tables);
        // A mode can be there from before this Connection.
        if (!keyTablesRead) void keeper.follow();
        keyTablesRead = true;
      } else say('this tmux has no key tables for a control client: every key goes to the program');
    });
  }

  /** The active Pane as tmux has it, also while the Topology is still to hear of it. */
  function activePaneId(): string | undefined {
    const active = state.topology.activePane?.id;
    if (landed && landed.from !== active) landed = null;
    return landed?.paneId ?? active;
  }

  /**
   * Where the keys of one Pane's Surface go.
   *
   * Only the active Pane's Surface holds the keyboard, so a key that comes
   * from any other Surface is a late one: a split or a Pane change moved the
   * keyboard, and the key was already on its way. It goes to the active Pane,
   * which is where the user is looking. A scroll or a tap (a gesture) is of
   * its own Surface, and goes to its own Pane.
   */
  function inputFor(paneId: string): Pick<PaneInput, 'type' | 'press'> {
    const own = lanes.keys(paneId);
    const addressed = () => activePaneId() ?? paneId;
    return {
      type: (bytes, gesture = false) => {
        if (gesture) own.type(bytes, true);
        else if (bytes.length > 0) typedKey({ kind: 'text', bytes: Array.from(bytes), gesture: false }, addressed());
      },
      press: (key) => typedKey({ kind: 'key', key }, addressed()),
    };
  }

  let detached = false;
  let viewsFor: string | null = null;
  let serverPid: number | null = null;

  function viewFor(paneId: string, reconnect = false): PaneView {
    const existing = views.get(paneId);
    if (existing && !reconnect) return existing;

    const mine = generation;
    /**
     * The Client as it is now, refused once this view's Connection is over.
     *
     * Refused as a rejection, never a throw: PaneReader promises, and its
     * callers catch rejections. A throw went past them, up through a gesture
     * handler, and React Native ended the app.
     */
    const reading = async () => {
      if (stale(mine) || !client) throw new NoConnection();
      return client;
    };
    const reader: PaneReader = {
      paneState: (id) => reading().then((current) => current.paneState(id)),
      captureNative: control?.captureNative && (async (id, tag, grid, cursor) => {
        if (stale(mine) || !client) throw new NoConnection();
        return client.captureNative(id, tag, grid, cursor);
      }),
      nativeSurface: control?.nativeSurface,
      captureScreen: (id, captured) => reading().then((current) => current.captureScreen(id, captured)),
      captureScrollback: (id, start, end) => reading().then((current) => current.captureScrollback(id, start, end)),
      captureSelection: (id, start, end) => reading().then((current) => current.captureSelection(id, start, end)),
    };
    const events: PaneViewEvents = {
      onScroll: (position) => paneSaid(generation, paneId, { scrolled: position }),
      onOlderUnavailable: (blocked) => {
        if (state.olderUnavailable !== blocked) change({ olderUnavailable: blocked });
      },
      onMouseTracking: (wanted) => paneSaid(mine, paneId, { mouseTracking: wanted }),
      onRowInSight: (row) => paneSaid(mine, paneId, { rowInSight: row }),
      onAlternate: (alternate) => paneSaid(mine, paneId, { alternate }),
      onPainted: () => {
        if (!stale(mine)) change(paintedChange(paneId, true));
      },
      onError: (error) => {
        if (stale(mine)) return;
        // A failed read for a Selection is told even with no Connection: the
        // Banner says the link is down, but not that the long press is lost.
        if (error instanceof SelectionCaptureFailed) {
          say(`pane ${paneId}: the Selection read failed: ${describeError(error.reason)}`);
          raiseTrouble(SELECTION_READ_FAILED, true);
        } else if (!(error instanceof NoConnection)) {
          raiseTrouble(describeError(error));
        }
      },
    };
    if (existing) {
      existing.reattach(reader, events);
      return existing;
    }
    const input = inputFor(paneId);
    const view = createPaneView(
      paneId,
      reader,
      // Input is what says the phone is the one in use, so it is what takes
      // the Window back from a laptop that resized it, and its colours with it.
      {
        type: (bytes, gesture) => {
          if (gesture && answerAct('scroll-program', state.typing) !== 'now') return;
          if (!takesSurfaceKey()) return;
          if (sizing.reclaim() || taken) reclaimColours();
          input.type(bytes, gesture);
        },
        press: (key) => {
          if (!takesSurfaceKey()) return;
          if (sizing.reclaim() || taken) reclaimColours();
          input.press(key);
        },
      },
      events,
      { clock, log, scrollLog: options.scrollLog, cover: keeper },
    );
    views.set(paneId, view);
    if (!client) detached = true;
    if (detached) view.detach();
    unheard.delete(paneId);
    const shown = onScreen.get(paneId);
    say(
      `view for ${paneId} created` +
        (shown
          ? `, over a Surface that ${shown.grid ? `reported ${shown.grid.cols}x${shown.grid.rows}` : 'has not reported'}`
          : ', with no Surface yet'),
    );
    if (shown) {
      view.setSurface(shown.surface);
      if (shown.grid) view.reportGrid(shown.grid);
    }
    view.setPaused(suspended);
    view.setCursor(cursorWanted(paneId));
    return view;
  }

  /**
   * Brings the views into line with the Panes the Topology now has.
   *
   * Three things at once, because they are one question — which Panes are on
   * screen. A Pane that has left (a Window switch, a kill on the laptop)
   * releases its view. A Pane that is still there and has a Surface but no
   * view *gets one*, which is what re-creates every view after a replacement:
   * the Surfaces belong to the screen and did not go anywhere, so a fresh view
   * over the same Surface resyncs it from a fresh capture exactly as a first
   * paint does. And one cursor at most, in the Pane the keyboard is in —
   * remembered by each view so a repaint does not bring a second one back.
   *
   * The Surface itself is *kept* when its Pane leaves. It is the screen's, and
   * the screen says when it goes — and the screen may not agree that it has:
   * React folds two Topologies published in one turn into one render, so a
   * Pane that left and came back between them has a Surface that never
   * unmounted. Forgetting it here left that Surface with no view, which is a
   * Pane showing nothing that no tap or byte could ever reach again.
   */
  function pruneViews(next: Topology): void {
    // A replacement server can use both the old Pane number and the old Session name.
    const identity = serverPid !== null && currentSessionId !== null
      ? JSON.stringify([state.fingerprint, serverPid, currentSessionId]) : null;
    if (detached && (!identity || identity !== viewsFor)) releaseViews();
    viewsFor = identity;
    const reconnect = detached;
    detached = false;
    const wanted = new Set(next.panes.map((pane) => pane.id));
    for (const [id, view] of [...views]) {
      if (wanted.has(id)) {
        if (reconnect) viewFor(id, true);
        continue;
      }
      say(`${id} left the Topology; its view is released${onScreen.has(id) ? ', Surface kept' : ''}`);
      view.dispose();
      views.delete(id);
      paneFacts.delete(id);
    }
    for (const id of onScreen.keys()) {
      if (wanted.has(id)) viewFor(id);
    }
    for (const [id, view] of views) view.setCursor(cursorWanted(id, next.activePane?.id));
  }

  /** Disposes every view but keeps the Surfaces, which the screen still holds. */
  function releaseViews(): void {
    if (views.size > 0) say(`releasing ${views.size} views; ${onScreen.size} Surfaces kept`);
    for (const view of views.values()) view.dispose();
    views.clear();
    paneFacts.clear();
  }

  /**
   * The Attach's writes to the records: a Recent Session, the Last Place a
   * cold start goes back to, the Last Opened that Home marks, and the Place. Kept on one chain so that close
   * can wait for all of them. The store, not this chain, keeps two writes from
   * running at once.
   */
  let arrivalWrites = Promise.resolve();
  let sessionRevision = 0;
  /**
   * A Session switch in progress. What it is waiting for is a Pending Action
   * (`write` is its state, as `actionOf` reads it), and Typing stays closed
   * while that Pending Action holds its Target. The rest is the record that the
   * Host's Session events fill in on the way.
   */
  type PendingSwitch = {
    destination: SessionDestination;
    confirmed: { sessionId: string; revision: number } | null;
    write: HostWrite;
  };
  let pendingSwitch: PendingSwitch | null = null;
  function switchHolds(): boolean {
    return pendingSwitch !== null && holdsItsTarget(actionOf<void>(pendingSwitch.write, `switch:${pendingSwitch.destination.sessionName}`, { kind: 'applied' }));
  }

  function clearStaleSessionTopology(error: unknown) {
    change({ topology: EMPTY_TOPOLOGY });
    raiseTrouble(describeError(error));
  }

  function currentSessionTarget(): string {
    return currentSessionId ?? state.sessionName;
  }

  function renameCurrentSession(name: string): void {
    if (currentSessionId === null) return;
    if (pendingSwitch?.confirmed?.sessionId === currentSessionId) {
      pendingSwitch.destination = { ...pendingSwitch.destination, sessionName: name };
    }
    change({ sessionName: name });
    if (state.phase.kind === 'connected') arrived(name, state.topic?.id ?? null);
  }

  /**
   * The Tab the Web View shows for the current owner. A change of owner drops
   * it with no write, so the Web View that the change dismisses finds its token
   * stale, and the Topic or Session the user left keeps its Tab.
   */
  let shownTab: ShownTab | null = null;
  let tabTokens = 0;
  /** A Place to go back to once the Session is attached. See restorePlace. */
  let pendingRestore: Place | null = restoreFor(options.destination);
  let restoring = false;
  /** The Place last written, so that a change which moves nothing writes nothing. */
  let writtenPlace = '';

  /** Whose Place the Attach writes now: its Topic, else its Session. */
  function ownerNow(): PlaceOwner {
    return placeOwner(state.topic?.id ?? null, state.sessionName);
  }

  /**
   * Whether the Window shown is one the user stopped in. Not during a Session
   * switch or a restore: the Topology then shows a Window that the user is
   * only passing through.
   */
  function stopped(): boolean {
    return !closed && state.phase.kind === 'connected' && !pendingSwitch && !pendingRestore && !restoring;
  }

  /** Writes the Place when the user moved in the Topic or the Session. */
  function notePlace(): void {
    const window = state.topology.activeWindow;
    if (!window || !stopped()) return;
    const place = {
      hostId: host.id,
      owner: ownerNow(),
      session: state.sessionName,
      window: { id: window.id, index: window.index, name: window.name },
      pane: state.topology.activePane?.id ?? null,
      tab: shownTab?.tab ?? null,
    };
    const written = JSON.stringify(place);
    if (written === writtenPlace) return;
    writtenPlace = written;
    const at = new Date(clock.now()).toISOString();
    arrivalWrites = arrivalWrites.then(() => store.rememberPlace({ ...place, at })).catch(() => {});
  }

  /**
   * Goes back to the Place of a Topic or Session just opened: its Window, then
   * its Pane. The Tab is the Terminal Screen's to show, so it waits in the state.
   */
  async function restorePlace(mine: number): Promise<void> {
    const place = pendingRestore;
    const current = client;
    if (!place || !current || stale(mine)) return;
    pendingRestore = null;
    if (!sameOwner(ownerNow(), place.owner) || state.sessionName !== place.session) {
      say(`not restoring the Place of ${describeOwner(place.owner)}: the Attach is in ${state.sessionName} now`);
      notePlace();
      visitShownPanes();
      return;
    }
    restoring = true;
    try {
      const window = placeWindow(state.topology.windows, place.window);
      if (window && !window.active) {
        say(`restoring the Place: Window ${window.index} (${window.id})`);
        expectFocus({ kind: 'session-window-changed', window: window.id });
        await current.selectWindow(currentSessionTarget(), window.index);
        await settleAfterVerb(mine);
        if (stale(mine)) return;
      } else if (!window && place.window) {
        say(`the Place's Window ${place.window.id} is gone; staying in tmux's active Window`);
      }
      if (place.pane && place.pane !== state.topology.activePane?.id &&
          state.topology.panes.some((pane) => pane.id === place.pane)) {
        say(`restoring the Place: Pane ${place.pane}`);
        selectPane(place.pane);
      }
      if (place.tab && sameOwner(ownerNow(), place.owner)) {
        // The Web View that the opener pushed with the Place's Tab can be up
        // already: its token stays the one that counts.
        if (shownTab?.tab.url !== place.tab.url) shownTab = { token: ++tabTokens, tab: place.tab };
      }
    } catch (error) {
      if (!stale(mine)) raiseTrouble(describeError(error));
    } finally {
      restoring = false;
      notePlace();
      visitShownPanes();
    }
  }

  function arrived(sessionName: string, topicId: string | null): void {
    arrivalWrites = arrivalWrites.then(async () => {
      await store.rememberSession(host.id, sessionName);
      await store.rememberLastPlace({ hostId: host.id, session: sessionName, topicId });
      await store.rememberLastOpened({ hostId: host.id, owner: placeOwner(topicId, sessionName), session: sessionName });
    }).catch(() => {});
  }

  const paneVisit = createPaneVisit();

  /**
   * The active Window's shape when it was last zoomed, or last asked to be.
   * See keepZoom.
   */
  let zoomedShape: string | null = null;
  /** How many re-applications of the Zoom preference, or reads that may lead to one, are on their way to tmux. */
  let zoomsSettling = 0;

  /**
   * Whether the Window tmux shows unzoomed is about to be zoomed again by the
   * Zoom preference: after a Window switch, a split, or a Connection that has
   * not applied the preference yet. The Terminal Screen draws its every Pane
   * only until then. A Window the user unzoomed at the laptop, in the shape it
   * was zoomed in, stays as they put it.
   */
  function reZoomDue(): boolean {
    if (zoomsSettling > 0) return true;
    const { activeWindow, panes } = state.topology;
    return state.zoomed && activeWindow !== undefined && !activeWindow.zoomed && panes.length > 1 &&
      windowShape(state.topology) !== zoomedShape;
  }

  /** Unread on visit for the Panes the Terminal Screen shows, once they settle. See `PaneVisit`. */
  let chatViewUp = false;
  function visitShownPanes(): void {
    paneVisit.observe(shownPanes(state.topology, chatViewUp), stopped() && !reZoomDue(), (panes) =>
      options.markPanesRead?.(host.id, panes) ?? false);
  }
  const stopHearingHostServer = options.onHostServerChange?.(host.id, visitShownPanes);

  /** An entry: the Attach moved to another Session. */
  function enterVisit(): void {
    paneVisit.enter();
    visitShownPanes();
  }

  /** `arrive: false` leaves the arrival to the rename that is on its way. */
  function acceptDestination(destination: SessionDestination, { arrive = true } = {}): void {
    const topic = destination.topic;
    const otherTopic = (topic?.id ?? null) !== (state.topic?.id ?? null);
    const otherOwner = !sameOwner(placeOwner(topic?.id ?? null, destination.sessionName), ownerNow());
    const moved = otherTopic || destination.sessionName !== state.sessionName;
    if (moved) cancelPick();
    if (destination.sessionName !== state.sessionName) lastSessionId = currentSessionId;
    if (otherOwner) shownTab = null;
    // The Topic followed now keeps its view: its subscription pushes each change.
    const followed = topic !== null && !otherTopic && state.topic !== null && topicFeed?.id === topic.id;
    change({ sessionName: destination.sessionName, topic: topic
      ? (followed ? state.topic : { id: topic.id, view: topicStartingFrom(topic.seed ?? (state.topic?.id === topic.id ? lastTopic(state.topic.view) : null)) })
      : null });
    followTopic();
    if (arrive && state.phase.kind === 'connected') {
      arrived(state.sessionName, state.topic?.id ?? null);
      options.recordSessionVisit?.(host, state.sessionName);
    }
    if (moved) enterVisit();
  }

  /** How many screens show the Topic now. Its detail is followed only while one does. */
  let topicShown = 0;
  /** The `topic` subscription held now: for which Topic, and on which Connection. */
  let topicFeed: { id: TopicId; generation: number; stop: () => void } | null = null;

  /**
   * Holds a `topic` subscription while a screen shows the Topic of a
   * connected Attach, and ends it otherwise. `again` ends the one held and
   * starts a new one. Each push settles the Topic's view; a push for a
   * subscription that has ended is dropped.
   */
  function followTopic(again = false): void {
    const topic = state.topic;
    const wanted = !closed && !state.keyChanged && topic !== null && topicShown > 0 && options.followTopic !== undefined &&
      state.phase.kind === 'connected';
    if (wanted && !again && topicFeed?.id === topic.id && topicFeed.generation === generation) return;
    const held = topicFeed;
    topicFeed = null;
    held?.stop();
    if (!wanted || !options.followTopic) return;
    const feed = { id: topic.id, generation, stop: () => {} };
    topicFeed = feed;
    say(`following Topic ${topic.id}`);
    change({ topic: { ...topic, view: loadingTopic(topic.view) } });
    const stop = options.followTopic(host.id, topic.id, (read) => {
      if (topicFeed !== feed || state.topic?.id !== feed.id) return;
      change({ topic: { id: feed.id, view: settledTopic(state.topic.view, read) } });
    });
    if (topicFeed === feed) feed.stop = stop;
    else stop();
  }

  function refreshTopic(): void {
    followTopic(true);
  }

  // ------------------------------------------------------------- Pane colours

  let colours: PaneColours | null = options.colours ?? null;
  /** The Panes the current Client has told tmux the current colours for. */
  let coloured = new Set<string>();

  /**
   * Whether another screen moved the focus on the Session shown, or came
   * into it, since the phone last wrote the Window's colours. The other half
   * of the mark is sizing's: a Window at a size the phone did not ask for.
   * Either makes the next key on the phone write the Window's colours again,
   * beside the size reclaim.
   */
  let taken = false;

  /**
   * The focus changes the phone asked for and tmux has not yet told of.
   * Their notifications are the phone's own, not another screen acting.
   * `undefined` matches any Pane or Window: a pick toward a direction does
   * not know where it lands.
   */
  type OwnFocus =
    | { kind: 'window-pane-changed'; window: string; pane: string | undefined }
    | { kind: 'session-window-changed'; window: string | undefined };
  let ownFocus: OwnFocus[] = [];
  /**
   * How many to keep. A select that changes nothing is told of by nothing,
   * and its entry would otherwise wait for good.
   */
  const OWN_FOCUS_KEPT = 4;

  function expectFocus(focus: OwnFocus): void {
    ownFocus.push(focus);
    if (ownFocus.length > OWN_FOCUS_KEPT) ownFocus.shift();
  }

  function windowTaken(by: string): void {
    if (!taken) say(`another screen took the Window (${by}); the next key writes the Theme's colours`);
    taken = true;
  }

  /**
   * Marks the Window taken for a focus change on the Session shown that the
   * phone did not ask for: tmux cannot say which Client made one, and only
   * the phone knows the ones it sent.
   */
  function focusChanged(event: Extract<ControlEvent, { kind: 'window-pane-changed' | 'session-window-changed' }>): void {
    if (event.kind === 'window-pane-changed') {
      // tmux tells of every Window on the server.
      if (event.window !== state.topology.activeWindow?.id) return;
    } else if (event.session !== currentSessionId) {
      return;
    }
    const pane = event.kind === 'window-pane-changed' ? event.pane : undefined;
    const own = ownFocus.findIndex((focus) => focus.kind === event.kind &&
      (focus.window ?? event.window) === event.window &&
      (focus.kind !== 'window-pane-changed' || (focus.pane ?? pane) === pane));
    if (own >= 0) {
      ownFocus.splice(own, 1);
      return;
    }
    windowTaken(`a focus change the phone did not make, ${event.kind} ${event.window}`);
  }

  /**
   * The other screens' control Clients, by name, as last read: those that
   * attached without `ignore-size`. Read at Attach and each time a Client
   * comes into a Session, so that a Client's flags are known before it
   * detaches, when tmux no longer lists it.
   */
  let screens = new Set<string>();

  function readScreens(): void {
    const mine = generation;
    const current = client;
    if (!current) return;
    background(mine, async () => {
      const read = await current.otherScreens();
      if (!stale(mine) && client === current) screens = read;
    });
  }

  /**
   * Another Client came into a Session. Into the one shown, it took the
   * Window. Either way, its flags are read now, while tmux still lists it.
   */
  function clientCameIn(event: Extract<ControlEvent, { kind: 'client-session-changed' }>): void {
    if (event.session === currentSessionId) windowTaken(`${event.client} came into the Session`);
    readScreens();
  }

  /**
   * A screen's control Client detaching leaves its Colour Report on the Panes,
   * so the phone writes its own again. A Listener detaching writes nothing:
   * nobody acted.
   */
  function clientDetached(name: string): void {
    if (!screens.delete(name)) return;
    say(`the screen ${name} detached; writing the Theme's colours to the Session again`);
    reportColours('session');
  }

  /** The first key after another screen took the Window. */
  function reclaimColours(): void {
    say('the phone is in use; writing the Theme\'s colours to the Window again');
    reportWindowColours();
  }

  /** Which Panes a colour report goes to. */
  type ColourTargets = 'untold' | 'session' | readonly string[];

  /**
   * Tells tmux the Theme's colours, without holding anything up. Safe to call
   * at any time: nothing goes on the wire while the app is in the background,
   * and a refusal is ignored.
   *
   * `untold`, for a Pane that appears: each Pane of the Session that has not
   * had the colours from this Client yet. The whole Session and not only the
   * Window on screen, because a program in another Window reads the colours
   * when it starts, not when it is shown.
   *
   * `session` or a list of Panes, where the phone's user acted: every one of
   * them, told before or not. Another Client, such as desktop Muxify, writes
   * its own colours on the same Panes, and tmux answers with the last report
   * any Client wrote, so the screen in use writes again.
   */
  function reportColours(targets: ColourTargets = 'untold'): void {
    const mine = generation;
    const current = client;
    const wanted = colours;
    const reported = coloured;
    if (!current || !wanted || suspended || state.keyChanged) return;
    // A forced write covers the Window shown, which is what a taken mark asks for.
    if (targets !== 'untold') taken = false;
    background(mine, async () => {
      const ids = typeof targets === 'string' ? await current.sessionPaneIds(currentSessionTarget()) : targets;
      if (stale(mine) || wanted !== colours || reported !== coloured) return;
      const told = targets === 'untold' ? ids.filter((id) => !reported.has(id)) : ids;
      if (told.length === 0) return;
      for (const id of told) reported.add(id);
      say(`reporting the Theme's colours to ${told.join(' ')}`);
      await current.reportPaneColours(told, wanted);
    });
  }

  /** Every Pane of the Window shown, for a pick made on the phone. */
  function reportWindowColours(): void {
    reportColours(state.topology.panes.map((pane) => pane.id));
  }

  // ------------------------------------------------------------------- Attach

  async function connect(): Promise<void> {
    const mine = generation;
    try {
      // Read again each time: a Try again after Edit Host is a try with the
      // edit in it.
      const saved = (await store.load()).hosts.find((each) => each.id === host.id);
      if (stale(mine)) return;
      if (saved) host = saved;
      say(`connecting to ${host.displayName} (${host.address}:${host.port}) for ${state.sessionName}`);
      const opened = await openConnection(host, (step) => {
        if (!stale(mine)) change({ step });
      });
      if (stale(mine)) {
        say('Connection opened after it was no longer wanted; closing it');
        await opened.close();
        return;
      }
      connection = opened;
      say(`Connection open; Host key ${opened.verdict.kind}`);
      opened.suspected?.(() => checkLink(mine, 'a screen found the Connection slow'));

      // Trust on first use: remember the key the first time, and say so loudly
      // when it changes. The Connection is not blocked either way — someone
      // who has just rebuilt a machine still has to reach it.
      if (opened.verdict.kind === 'first-sight') {
        await store.rememberFingerprint(host.id, opened.fingerprint);
      }
      if (stale(mine)) return;
      if (opened.verdict.kind === 'changed') cancelPick();
      change({
        step: 'attaching',
        fingerprint: opened.fingerprint,
        keyChanged: opened.verdict.kind === 'changed',
      });

      // No Surface is waited for: a Place's Web View can stand where the
      // Terminal Screen would be. A Client that has said no size leaves the
      // Window at its own size, and the size goes out once a Surface settles.
      const stable = sizing.stableGrid();
      say(`opening the Control Connection${stable ? ` at ${stable.cols}x${stable.rows}` : ', to be sized once a Surface settles'}`);

      // This is Attach: one channel, no PTY, and no Session option touched.
      const opening = await openControlConnection(
        opened.transport,
        {
          sessionName: state.sessionName,
          tmuxExecutablePath: host.tmuxExecutablePath,
          log,
          clock,
          watch: {
            afterMs: ASK_MS,
            silent: (current) => checkLink(mine, `a command waited ${ASK_MS / 1000} s with no reply`, current, ASK_MS),
          },
        },
        {
          // Straight to the Pane it belongs to. A Window that is not zoomed
          // has a view for each of them, and this is the thing an attached
          // client could not do: its byte stream is one composited Window.
          onOutput: (pane, bytes) => {
            if (stale(mine)) return;
            const view = views.get(pane);
            if (view) {
              view.receive(bytes);
              return;
            }
            // Worth a line only for a Pane that should have one; see unheard.
            if (unheard.has(pane) || !state.topology.panes.some((each) => each.id === pane)) return;
            unheard.add(pane);
            say(`output for ${pane}, which is in the Window but has no view (${bytes.length} bytes)`);
          },
          onNotification: (event) => {
            if (stale(mine) || state.phase.kind === 'disconnected') return;
            if (event.kind === 'activity') return views.get(event.pane)?.activity();
            if (event.kind === 'pane-mode-changed') followMode();
            if (event.kind === 'paused') return views.get(event.pane)?.resync();
            if (event.kind === 'session-changed') {
              const changed = currentSessionId === null
                ? event.name !== state.sessionName
                : currentSessionId !== event.session;
              currentSessionId = event.session;
              if (changed) {
                sessionRevision += 1;
                cancelPick();
              }
              topology?.attachedTo(currentSessionTarget());
              // The options that read keys are of a Session.
              readKeyTables();
              if (pendingSwitch?.destination.sessionName === event.name && pendingSwitch.confirmed === null) {
                acceptDestination(pendingSwitch.destination);
                pendingSwitch.confirmed = { sessionId: event.session, revision: sessionRevision };
              } else if (changed) {
                const detail = state.topic ? lastTopic(state.topic.view) : null;
                acceptDestination({ sessionName: event.name, topic: detail?.sessions.some((session) => session.name === event.name)
                  ? { id: detail.id, seed: detail } : null });
              } else if (event.name !== state.sessionName) {
                renameCurrentSession(event.name);
              }
            }
            if (event.kind === 'session-renamed') {
              refreshSessions();
              if (event.session === currentSessionId) renameCurrentSession(event.name);
            }
            if (event.kind === 'sessions-changed') refreshSessions();
            // Before the Topology moves: the Window shown is the one it names.
            if (event.kind === 'window-pane-changed' || event.kind === 'session-window-changed') focusChanged(event);
            if (event.kind === 'client-session-changed') clientCameIn(event);
            if (event.kind === 'client-detached') clientDetached(event.client);
            topology?.apply(event);
          },
          // A Connection lost while nobody is looking is the foreground check's
          // business rather than the transport-loss policy's: reconnecting
          // into a suspended app costs the Host a Connection nothing draws.
          // A `local` close is this Attach's own, made by whatever already said why it ended.
          onClosed: (detail, cause) => {
            if (cause === 'local') return;
            // tmux says the same for a detach and for a Session that ended. After a key of the user, the Session can still run.
            ended(mine, cause === 'exit' && (following !== null || clock.now() - boundAt < BINDING_EXIT_MS)
              ? { kind: 'user-closed', detail: `A tmux key binding, such as detach, disconnected the phone from ${state.sessionName}.` }
              : reasonForClosure(cause, detail));
          },
        },
      );
      if (stale(mine) || state.phase.kind === 'disconnected') {
        await opening.close();
        return;
      }

      control = opening;
      client = new TmuxClient(opening);
      topology = createTopologyStore(client, currentSessionTarget(), {
        onTrouble: (error) => {
          if (!stale(mine)) raiseTrouble(describeError(error));
        },
        log,
      });
      // Publishing the Topology is all that is needed: the Surfaces on screen
      // are derived from it, so a split made on the laptop, a Window switch or
      // somebody else's `select-pane` all arrive the same way.
      let windowSize: Grid | null = null;
      /**
       * tmux drops the zoom by itself whenever the Window changes under it: a
       * split, a Pane closing or a plain `select-pane`, made on the laptop or
       * by a program in a Pane. The preference says the phone wants one Pane,
       * so a Window that lost its zoom that way is zoomed again. A Window in
       * the shape it was zoomed in was unzoomed on purpose, by someone at the
       * laptop, and is left as they put it.
       */
      zoomedShape = null;
      let wasZoomed = false;
      const keepZoom = (next: Topology) => {
        if (state.keyChanged) return;
        const window = next.activeWindow;
        const unzoomed = wasZoomed && !window?.zoomed;
        wasZoomed = window?.zoomed ?? false;
        if (!window || next.panes.length < 2) return;
        const shape = windowShape(next);
        if (window.zoomed) {
          zoomedShape = shape;
          return;
        }
        if (!state.zoomed) return;
        if (shape === zoomedShape) {
          // A plain `select-pane` also drops the zoom in this shape, and
          // tmux names the new active Pane only in the notification after
          // it. One round trip tells the two apart, and until it answers the
          // Panes that zoom hid are not read.
          if (unzoomed) {
            zoomsSettling += 1;
            background(mine, async () => {
              try {
                await topology?.refresh();
              } finally {
                zoomsSettling -= 1;
                visitShownPanes();
              }
            });
          }
          return;
        }
        zoomedShape = shape;
        say(`Window ${window.id} changed and lost its zoom; applying the Zoom preference again`);
        background(mine, () => settleAfterVerb(mine));
      };
      topology.subscribe((next) => {
        if (stale(mine)) return;
        if (detached && state.keyChanged) return;
        // A Pane that came while the user stays on another is not where the user looks, whatever tmux says.
        const { stay } = makes;
        const came = next.activePane && !state.topology.panes.some((pane) => pane.id === next.activePane?.id);
        if (stay !== null && came && next.panes.some((pane) => pane.id === stay)) {
          topology?.activate(stay);
          return;
        }
        pruneViews(next);
        keepZoom(next);
        if (next.panes.some((pane) => !coloured.has(pane.id))) reportColours();
        const activeId = next.activePane?.id;
        const moved = activeId !== state.topology.activePane?.id;
        change({
          topology: next,
          ...(moved
            ? (paneFacts.get(activeId ?? '') ?? UNREAD_PANE)
            : {}),
        });
        if (moved) followMode();
        holding({ kind: 'listed', panes: new Set(next.panes.map((pane) => pane.id)) });
        for (const pane of next.panes) madeButUnlisted.get(pane.id)?.();
        const size = windowGrid(next);
        if (!size) return;
        sizing.windowSized(size);
        keeper.resized(size);
        // A Window that changed size has its Panes drawn for the old width,
        // and their output does not redraw all of it. Captures do.
        if (windowSize && !sameGrid(size, windowSize)) {
          say(`Window resized to ${size.cols}x${size.rows}; resyncing every Pane`);
          for (const view of views.values()) view.resync();
        }
        windowSize = size;
      });

      // A line of trouble is about a command on this Connection, and none has failed yet.
      // A Connection that reached here has cleared whatever ended the last one: the link is up.
      stopWatching();
      everConnected = true;
      failedAttachments = 0;
      link = UP;
      change({ phase: { kind: 'connected' }, link: UP, olderUnavailable: false, ...noTrouble() });

      // Stamped on a Session that actually opened, not on one that was only
      // tapped: the Host Screen's order is a record of where you have been,
      // and a Session that refused to attach is not somewhere you have been.
      arrived(state.sessionName, state.topic?.id ?? null);
      options.recordSessionVisit?.(host, state.sessionName);
      followTopic();
      enterVisit();

      // Size first when a grid has settled, so the capture that follows is of
      // a Pane the size of the Surface. With none, the first settled grid
      // resizes the Window later, and the resize resyncs every Pane.
      if (!state.keyChanged) sizing.attached();
      // Each Pane with keys from before this Connection reads its mark now,
      // and sends, holds or discards them on the answer. A split or New Window
      // that the last Connection lost reads the Session's Op, and is sent again
      // only when tmux did not run it.
      // A reconnect can find a different Host. Do not replay a Lane until the user accepts its key.
      if (!state.keyChanged) lanes.connected(client);
      readKeyTables();
      const server = client.verbServer();
      void server.then(({ guarded, serverPid: pid }) => {
        if (!stale(mine)) serverPid = pid;
        if (!guarded && !stale(mine)) {
          say('this tmux is older than 3.2: a line from a lost Connection that arrives late can type its keys twice');
        }
      });
      // A phone is too narrow for side-by-side Panes, so a split Session
      // arrives with its active Pane filling the Window.
      if (!state.keyChanged) {
        await client.setZoom(currentSessionTarget(), state.zoomed);
        if (stale(mine)) return;
        say(`Zoom preference ${state.zoomed ? 'on' : 'off'} applied; reading the Topology`);
      }
      await topology.refresh();
      if (stale(mine)) return;
      refreshSessions();
      reportColours();
      readScreens();
      if (!state.keyChanged) await restorePlace(mine);
      const { serverPid: listedPid } = await server;
      if (stale(mine)) return;
      listedServer = listedPid;
      change({ arrived: true });
      await runHeldPick(mine);
    } catch (error) {
      if (stale(mine)) return;
      // Connected is published before the open has read the Topology. A link
      // that dropped since then has already ended this Connection with the
      // close's reason, a loss that a restore can mend; the read that failed
      // with it would say only "unknown", which no restore tries again.
      if (state.phase.kind === 'disconnected') {
        say(`connect failed after the Connection ended: ${describeError(error)}`);
        return;
      }
      say(`connect failed: ${describeError(error)}`);
      // Two stages, two vocabularies. Before the Control Connection is open
      // the failure is the SSH library's; after it, it is tmux's own words.
      const reason = connection === null ? reasonForConnectFailure(error) : reasonForAttachFailure(error);
      ended(mine, reason);
    }
  }

  /**
   * The Connection is over.
   *
   * Everything belonging to it is closed and let go before the phase is
   * published, so a subscriber that reacts by reconnecting cannot find a
   * half-open Connection underneath.
   */
  function ended(
    mine: number,
    reason: DisconnectReason,
    after: 'restoring' | 'reconnecting' = 'reconnecting',
    keepSSH = false,
  ): void {
    if (stale(mine)) return;
    // Closing a pending attach also rejects its open promise. Count the loss once.
    generation += 1;
    // Not awaited: a Connection that has already ended has nothing to wait
    // for, and a reconnect must not be held up by a socket that will not shut.
    void teardown(keepSSH);
    stopWatching();
    // The Link Watch decides when to retry and when to report the loss.
    // A Connection that never opened has no link to watch.
    const watched = everConnected && !closed;
    if (watched) link = onEnd(link, reason, clock.now(), Math.random());
    const tryAt = watched ? nextTryAt(link) : null;
    say(
      `Connection ended: ${reason.kind} — ${reason.detail}` +
        (tryAt === null ? '; no automatic reconnect' : suspended ? '; it reconnects when the app is back' : `; it reconnects in ${Math.max(0, tryAt - clock.now())} ms`),
    );
    // A line of trouble is about a command on this Connection, and the Cover now says why it is over.
    // Nobody looks while the app is suspended, so it waits as disconnected for the foreground to try.
    const waiting = tryAt !== null && !suspended;
    if (tryAt === null && !suspended) cancelPick();
    change({ phase: waiting ? { kind: after } : { kind: 'disconnected', reason }, link, ...noTrouble() });
    if (!waiting || tryAt === null) return;
    // The screen draws again when the Grace Time ends, so the title can report a lost link.
    const graceEnd = graceEndsAt(link);
    if (graceEnd !== null) graceTimer = clock.after(Math.max(0, graceEnd - clock.now()), () => {
      graceTimer = null;
      if (!closed) change({});
    });
    // The first try is at once: in this turn, as a reconnect always was.
    if (tryAt <= clock.now()) {
      replace({ kind: after });
      return;
    }
    retryTimer = clock.after(tryAt - clock.now(), () => {
      retryTimer = null;
      if (closed || suspended || state.phase.kind !== 'reconnecting') return;
      replace({ kind: 'reconnecting' });
    });
  }

  /**
   * Releases the Connection. The views and sizing belong to the Attach.
   *
   * Answers when the socket is actually shut, which `close()` waits for and a
   * replacement does not: the holder promises that a Session is gone before
   * the next one is opened, and a Host with two Clients sizing it is exactly
   * what holding one Attach at a time is meant to prevent.
   */
  function teardown(keepSSH = false): Promise<void> {
    probe?.stop();
    probe = null;
    composer.interrupt();
    // Before the Control Connection closes, so an answer that the close fails
    // is already an answer from a Connection that ended.
    lanes.lost();
    const closingControl = control;
    const closingConnection = connection;
    connection = null;
    control = null;
    client = null;
    keyReader.forget();
    keyTablesRead = false;
    keeper.lost();
    landed = null;
    if (following) releaseFollowing(state.topology.activePane?.id ?? '');
    coloured = new Set();
    ownFocus = [];
    if (currentSessionId !== null) lastSessionId = currentSessionId;
    currentSessionId = null;
    topology?.dispose();
    topology = null;
    serverPid = null;
    if (closed) releaseViews();
    else {
      detached = views.size > 0;
      for (const view of views.values()) view.detach();
    }
    // Errors on the way out go nowhere on purpose: this Connection is already
    // over, and a Host that will not be said goodbye to politely is a Host the
    // socket drops anyway.
    // A busy tmux needs a fresh Client. Other screens can keep the live SSH Connection.
    const release = closed || keepSSH;
    return (async () => {
      try {
        await closingControl?.close();
      } finally {
        await (release || !closingConnection?.discard
          ? closingConnection?.close()
          : closingConnection.discard());
      }
    })().catch(() => {});
  }

  function checkLink(mine: number, sign: string, current = control, waited = 0): void {
    if (stale(mine) || suspended || !current || probe?.control === current) return;
    void askTmux(sign, current, waited).then((probed) => {
      if (probed === 'open' || probed === 'cancelled' || stale(mine) || suspended || state.phase.kind === 'disconnected') return;
      if (probed === 'busy' && state.phase.kind !== 'connected') failedAttachments += 1;
      if (current !== control) void current.close().catch(() => {});
      ended(mine, {
        kind: 'transport-lost',
        detail: probed === 'closed' ? 'The Connection to the Host was closed' : 'tmux did not answer on this Connection',
      }, 'reconnecting', probed === 'busy');
    });
  }

  /** An independent SSH channel separates a busy tmux from a lost link. A foreground check allows eight seconds of silence. */
  function askTmux(sign: string, current: ControlConnection | null, waited: number, foreground = false): Promise<Probed> {
    if (!current?.isOpen()) return Promise.resolve('closed');
    probe?.stop();
    say(`${sign}; asking tmux`);
    const started = clock.now();
    let stop = () => {};
    const asked = new Promise<Probed>((resolve) => {
      let answered = false;
      let sshAlive = false;
      const answer = (found: Probed) => {
        if (answered) return;
        answered = true;
        unwatch();
        if (found === 'open') {
          if (state.trouble?.text === BUSY) change(noTrouble());
          say(`tmux answered in ${clock.now() - started} ms; the link is open`);
        } else if (found === 'silent') say(`tmux did not answer in ${ASK_MS / 1000} s; the link is dead`);
        else if (found === 'closed' && control === current && state.phase.kind === 'connected') say('the channel closed while asking tmux');
        resolve(found);
      };
      stop = () => answer('cancelled');
      const since = started - waited;
      const report = foreground || !waited ? ASK_MS : REPORT_MS;
      let unwatch = current.whenQuiet(report, () => {
        if (foreground || !sshAlive) return answer('silent');
        unwatch = current.whenQuiet(replaceAfter(failedAttachments), () => answer('busy'), since);
        raiseTrouble(BUSY);
      }, since);
      if (!foreground) {
        void connection?.transport.exec('true').then(
          (result) => { sshAlive = result.exitCode !== -1; },
          () => {},
        );
      }
      current.run(['display-message', '-p', '']).then(
        () => answer('open'),
        () => answer('closed'),
      );
    });
    probe = { control: current, stop };
    void asked.then(() => {
      if (probe?.stop === stop) probe = null;
    });
    return asked;
  }

  /** A fresh Connection under the same Attach. */
  function replace(phase: AttachPhase): void {
    generation += 1;
    say(`replacing the Connection (generation ${generation})`);
    void teardown();
    connection = null;
    change({ phase, step: 'connecting', arrived: false, link });
    followTopic();
    void connect();
  }

  // ------------------------------------------------------------------- Reading

  function refreshSessions(): void {
    const mine = generation;
    const current = client;
    if (!current || suspended) return;
    void (async () => {
      try {
        const listed = await current.listSessions();
        // Checked again on the way back, not only on the way out: a read that
        // was in flight when the app was suspended is a read whose answer
        // nobody is looking at, and publishing it is drawing.
        if (!stale(mine) && !suspended) {
          say(`${listed.length} Sessions on the Host`);
          change({ sessions: listed });
        }
      } catch (error) {
        // A Session list that will not read is a picker with nothing new in
        // it, not a Connection worth taking down.
        if (!stale(mine)) say(`the Session list would not read: ${describeError(error)}`);
      }
    })();
  }

  // Session, Window and Pane numbers can all be reused when the server starts again.
  let listedServer: number | null = null;

  function pickAnswer(): ActAnswer {
    if (state.keyChanged) return 'host-key';
    if (switchHolds()) return 'switching';
    const answer = answerAct('pick', state.typing);
    return answer === 'now' && !state.arrived ? 'waits' : answer;
  }

  function cancelPick(): void {
    if (state.heldPick || state.pickFailure) change({ heldPick: null, pickFailure: null });
  }

  function holdPick(target: HeldPick['target'], label: string, afterWait?: () => void): void {
    change({ heldPick: { target, label, since: clock.now(), serverPid: listedServer, afterWait }, pickFailure: null });
  }

  function pickFailed(text: string): void {
    change({ heldPick: null, pickFailure: { text, at: clock.now() } });
  }

  async function moveToWindow(window: Window): Promise<void> {
    const mine = generation;
    const current = client;
    if (!current) throw new NoConnection();
    say(`selecting Window ${window.index}`);
    if (!window.active) expectFocus({ kind: 'session-window-changed', window: window.id });
    await current.selectWindow(currentSessionTarget(), window.index);
    await settleAfterVerb(mine);
    if (!stale(mine)) reportWindowColours();
  }

  function pickPane(id: string, afterWait?: () => void): ActAnswer | 'nothing' {
    const answer = pickAnswer();
    if (answer !== 'waits' && answer !== 'now') return answer;
    const pane = state.topology.panes.find((each) => each.id === id);
    const window = state.topology.activeWindow;
    if (!window || !pane || pane.active) {
      if (pane) holding({ kind: 'picked', paneId: id });
      cancelPick();
      return 'nothing';
    }
    if (answer === 'waits') {
      holdPick({ kind: 'pane', window: window.id, id }, `Pane ${pane.index}`, afterWait);
      return 'waits';
    }
    cancelPick();
    return selectPane(id) ? 'now' : 'nothing';
  }

  /** Read the pick after the fresh Topology. Cancel and a newer tap both win during the read. */
  async function runHeldPick(mine: number): Promise<void> {
    const pick = state.heldPick;
    if (!pick || stale(mine) || pickAnswer() !== 'now') return;
    const { target, label } = pick;
    if (listedServer === null || pick.serverPid === null) return pickFailed(`Could not verify ${label}`);
    if (listedServer !== pick.serverPid) return pickFailed(`${label} is closed`);
    const { windows, activeWindow } = state.topology;
    const window = windows.find((each) => each.id === (target.kind === 'pane' ? target.window : target.id));
    if (!window) return pickFailed(`${label} is closed`);
    const current = () => !stale(mine) && state.heldPick === pick && pickAnswer() === 'now';
    try {
      if (target.kind === 'pane' && activeWindow?.id !== target.window) {
        const listed = await client?.listPanes(currentSessionTarget(), window.index);
        if (!current()) return;
        if (!listed?.some((pane) => pane.id === target.id)) return pickFailed(`${label} is closed`);
      }
      if (!window.active) await moveToWindow(window);
      if (!current()) return;
      if (target.kind === 'pane') {
        const fresh = state.topology;
        if (fresh.activeWindow?.id !== target.window || !fresh.panes.some((pane) => pane.id === target.id)) {
          return pickFailed(`${label} is closed`);
        }
        selectPane(target.id);
      }
    } catch {
      if (current()) pickFailed(`Could not open ${label}`);
      return;
    }
    if (!current()) return;
    cancelPick();
    pick.afterWait?.();
  }

  function selectPane(paneId: string): boolean {
    const mine = generation;
    const current = client;
    const model = topology;
    const pane = state.topology.panes.find((each) => each.id === paneId);
    const windowIndex = state.topology.activeWindow?.index;
    if (pane) holding({ kind: 'picked', paneId });
    if (!current || !model || !pane || windowIndex === undefined || pane.active) {
      say(
        `selecting Pane ${paneId} did nothing: ${
          !current
            ? 'no Client'
            : !pane
              ? 'not in the Topology'
              : windowIndex === undefined
                ? 'no active Window'
                : 'it is already active'
        }`,
      );
      return false;
    }
    say(`selecting Pane ${paneId} (index ${pane.index}) in Window ${windowIndex}`);
    // Moved here first, then asked for. The cursor, the keyboard and the
    // Panes sheet all follow the Topology, so doing it in this order is the
    // difference between a tap that lands and one that lands a round trip
    // later. tmux's own `%window-pane-changed` arrives after and agrees.
    //
    // The one verb that settles nothing afterwards, and that is the point.
    // Zoom rides along in the command — `select-pane -Z`, so tmux carries it
    // across rather than dropping it for Muxify to put back — and the
    // Topology arrives in the notifications tmux sends of its own accord. A
    // read here would be a round trip the tap is waiting on for no answer it
    // does not already have.
    expectFocus({ kind: 'window-pane-changed', window: state.topology.activeWindow?.id ?? '', pane: paneId });
    model.activate(paneId);
    holding({ kind: 'known' });
    void (async () => {
      try {
        await current.selectPane(currentSessionTarget(), windowIndex, pane.index);
      } catch (error) {
        if (stale(mine)) return;
        raiseTrouble(describeError(error));
        // The move was made on a guess the Host has just refused, so the
        // guess is thrown away rather than left showing.
        background(mine, () => model.refresh());
      }
    })();
    reportWindowColours();
    return true;
  }

  /** Re-applies the Zoom preference and reads the Topology. Every verb ends here. */
  async function settleAfterVerb(mine: number): Promise<void> {
    const current = client;
    if (!current || stale(mine) || state.keyChanged) return;
    zoomsSettling += 1;
    try {
      // Selecting a Pane drops tmux out of zoom, and moving to another Window
      // lands on one nobody has zoomed, so the preference is re-applied rather
      // than assumed to have survived.
      await current.setZoom(currentSessionTarget(), state.zoomed);
      if (stale(mine)) return;
      await topology?.refresh();
      // Read after the verb, so the active Pane is whichever tmux says.
      if (!stale(mine)) holding({ kind: 'known' });
    } finally {
      zoomsSettling -= 1;
      visitShownPanes();
    }
  }

  async function runSessionVerb(verb: Verb, onFate?: OnFate, watch?: VerbWatch): Promise<void> {
    const answer = state.keyChanged ? 'host-key' : switchHolds() ? 'switching' : answerAct(verb.kind, state.typing);
    if (answer === 'host-key' || answer === 'switching') {
      onFate?.({ kind: 'dropped', reason: answer === 'host-key' ? 'the Host key changed' : 'the Session is changing' });
      return;
    }
    if (answer !== 'waits' && (answer !== 'now' || !client)) {
      onFate?.({ kind: 'dropped', reason: 'there was no Connection' });
      return;
    }
    say(describeVerb(verb));
    const from = state.topology.activePane?.id;
    const tap = (taps += 1);
    if (from !== undefined) {
      holding({ kind: 'tapped', id: tap, from, verb: verb.kind });
      watch?.tapped?.(tap);
    }
    let heard = false;
    const hear = (fate: VerbFate, behind = false) => {
      if (heard) return;
      heard = true;
      if (behind) onFate?.(fate, true);
      else onFate?.(fate);
    };
    const session = answer === 'waits' ? lastSessionId ?? state.sessionName : currentSessionTarget();
    let returned = false;
    await lanes.runVerb(verb, session, (fate) => {
      const behind = from !== undefined && makes.front !== tap;
      if (from !== undefined) {
        const listed = fate.kind === 'made' && state.topology.panes.some((pane) => pane.id === fate.paneId);
        holding({ kind: 'settled', id: tap, fate, listed });
      }
      if (fate.kind === 'made' && !state.topology.panes.some((pane) => pane.id === fate.paneId)) {
        madeButUnlisted.set(fate.paneId, () => {
          madeButUnlisted.delete(fate.paneId);
          hear(fate, behind);
        });
      } else {
        hear(fate, behind);
      }
      // A Pane the phone made takes the keyboard, when the verb ends as made,
      // which after a break is later than this call. A refused split leaves it where it was.
      if (fate.kind === 'made') {
        if (makes.stay === null) attach.setKeyboard('up');
        if (returned) background(generation, async () => {
          try { await settleAfterVerb(generation); }
          finally { madeButUnlisted.get(fate.paneId)?.(); }
        });
      }
    }, undefined, watch);
    returned = true;
    const mine = generation;
    const current = client;
    try {
      await settleAfterVerb(mine);
    } catch (error) {
      // The verb is done. A read after it that fails is not its error, and
      // a read whose Connection ended has nothing to add to the disconnect.
      if (client === current) raiseTrouble(describeError(error));
    } finally {
      // The Topology was read after the verb: a Pane it does not list is not coming.
      for (const tell of [...madeButUnlisted.values()]) tell();
      // The Lanes closed first, and say nothing.
      if (closed) hear({ kind: 'dropped', reason: 'the Session was left' });
    }
  }

  const attach: Attach = {
    hostId: host.id,
    hostName: host.displayName,
    composer,

    state: () => state,

    onCopied(listener: (text: string) => void): () => void {
      copyListeners.add(listener);
      return () => void copyListeners.delete(listener);
    },

    subscribe(listener: (next: AttachState) => void): () => void {
      listeners.add(listener);
      listener(state);
      return () => {
        listeners.delete(listener);
      };
    },

    refreshTopic,

    movedIntoTopic(session: SessionId, from: string, topic: TopicId): void {
      const here = currentSessionId === null ? state.sessionName === from : session === currentSessionId;
      if (closed || !here || state.topic?.id === topic) return;
      // The Host renames a Session it moves. Until tmux says so, the Attach has the old name, which is no arrival.
      acceptDestination({ sessionName: state.sessionName, topic: { id: topic, seed: null } }, { arrive: state.sessionName !== from });
    },

    terminalFocused(): () => void {
      const blur = paneVisit.focus();
      visitShownPanes();
      return () => { blur(); cancelPick(); };
    },

    chatViewShown(shown: boolean): void {
      if (closed || chatViewUp === shown) return;
      chatViewUp = shown;
      visitShownPanes();
    },

    showTopic(): () => void {
      topicShown += 1;
      followTopic();
      let shown = true;
      return () => {
        if (!shown) return;
        shown = false;
        topicShown -= 1;
        followTopic();
      };
    },

    async switchSession(destination: SessionDestination): Promise<void> {
      if (closed) throw new Error('This Attach has ended.');
      if (state.keyChanged) throw new Error('The Host key changed.');
      if (pendingSwitch) throw new Error('A Session switch is already in progress.');
      const held = destination.sessionName === state.sessionName;
      if (!held) cancelPick();
      // The Session held now, in a Topic: the Topic stays, so nothing moves.
      if (destination.topic === null && held && state.topic) {
        if (state.phase.kind === 'connected') options.recordSessionVisit?.(host, state.sessionName);
        return;
      }
      if (destination.topic === null && !held) {
        const topic = state.topic && lastTopic(state.topic.view);
        if (state.topic && !topic) {
          throw new Error('The current Topic has not loaded. Retry after it loads.');
        }
        if (topic?.sessions.some((session) => session.name === destination.sessionName)) {
          destination = { ...destination, topic: { id: topic.id, seed: topic } };
        }
      }
      // Also for the Topic or Session held now: Back from a Web View leaves its
      // Tab in the Place, and opening it again from the Host Screen shows it again.
      const restore = restoreFor(destination);
      if (held) {
        // With no Topic asked for, only the Session Place can move the user.
        if (destination.topic === null && !restore) {
          if (state.phase.kind === 'connected') options.recordSessionVisit?.(host, state.sessionName);
          return;
        }
        pendingRestore = restore;
        acceptDestination(destination);
        if (state.phase.kind === 'connected') await restorePlace(generation);
        return;
      }
      const mine = generation;
      const current = client;
      if (!current) throw new Error('The Session is not connected.');
      const observed = sessionRevision;
      const switching: PendingSwitch = { destination, confirmed: null, write: send(IDLE, clock.now()) ?? IDLE };
      pendingSwitch = switching;
      pendingRestore = restore;
      change({});
      try {
        await current.switchSession(destination.sessionName);
        if (stale(mine) || client !== current) throw new Error('The Attach changed before the Session opened.');
        if (switching.confirmed === null) {
          if (observed !== sessionRevision) throw new Error('The Host changed Session before the requested Session opened.');
          currentSessionId = null;
          acceptDestination(switching.destination);
        }
        if (state.sessionName !== switching.destination.sessionName ||
            (switching.confirmed !== null && (switching.confirmed.revision !== sessionRevision ||
              switching.confirmed.sessionId !== currentSessionId))) {
          throw new Error('The Host changed Session before the requested Session opened.');
        }
        const completedAt = sessionRevision;
        topology?.attachedTo(currentSessionTarget());
        sizing.sessionSwitched();
        try { await settleAfterVerb(mine); }
        catch (error) {
          if (!stale(mine)) clearStaleSessionTopology(error);
        }
        if (stale(mine) || client !== current) throw new Error('The Attach changed before the Session opened.');
        if (completedAt !== sessionRevision) {
          throw new Error('The Host changed Session before the requested Session opened.');
        }
        reportColours('session');
        await restorePlace(mine);
      } finally {
        if (restore && pendingRestore === restore) pendingRestore = null;
        if (pendingSwitch === switching) {
          switching.write = writeEnded(switching.write, { kind: 'done' }, clock.now());
          pendingSwitch = null;
          change({});
        }
      }
    },

    cancelPick,

    async selectWindow(id: string, afterWait?: () => void): Promise<ActAnswer> {
      const answer = pickAnswer();
      if (answer !== 'now' && answer !== 'waits') return answer;
      const window = state.topology.windows.find((each) => each.id === id);
      if (!window) throw new Error('The Window is closed.');
      if (answer === 'waits' && !window.active) {
        holdPick({ kind: 'window', id }, window.name || `Window ${window.index}`, afterWait);
        return 'waits';
      }
      cancelPick();
      if (answer === 'now') await moveToWindow(window);
      return 'now';
    },

    selectPane: pickPane,

    selectPaneToward(direction: PaneDirection): void {
      const answer = pickAnswer();
      if (answer === 'waits') {
        const pane = paneToward(state.topology, direction);
        if (pane) pickPane(pane.id);
        return;
      }
      if (answer !== 'now') return;
      cancelPick();
      const mine = generation;
      const current = client;
      if (!current) return;
      say(`selecting the Pane ${direction}`);
      const window = state.topology.activeWindow?.id;
      if (window && state.topology.panes.length > 1) {
        expectFocus({ kind: 'window-pane-changed', window, pane: undefined });
      }
      // Settles nothing, as selectPane does not: tmux's notifications carry
      // the new active Pane.
      background(mine, () => current.selectPaneToward(currentSessionTarget(), direction));
      holding({ kind: 'known' });
      // Toward a neighbour, so in the Window shown.
      reportWindowColours();
    },

    split: (direction, onFate, watch) => runSessionVerb({ kind: 'split', direction }, onFate, watch),
    swipeMake(to): boolean {
      const active = state.topology.activePane?.id;
      if (active === undefined) return false;
      const was = makes;
      holding({ kind: 'swiped', to, active });
      return makes !== was;
    },

    showMake: (id) => holding({ kind: 'pressed', id }),

    newWindow: (onFate, watch) => runSessionVerb({ kind: 'new-window' }, onFate, watch),

    setKeyboard(intent: KeyboardIntent): void {
      if (closed || state.keyboard === intent) return;
      say(`keyboard intent ${intent}`);
      change({ keyboard: intent });
    },

    settleOpen(intent: 'up' | 'down'): void {
      if (closed || state.keyboard !== 'onOpen') return;
      say(`keyboard intent ${intent}, settled by the open`);
      change({ keyboard: intent });
    },

    physicalKeyboardLeft(): void {
      if (closed || state.typing.kind !== 'open' || !paneVisit.focused() || state.keyboard === 'up') return;
      say('keyboard intent up, the physical keyboard left');
      change({ keyboard: 'up' });
    },

    setZoom(on: boolean): void {
      if (state.keyChanged) return;
      const mine = generation;
      say(`Zoom switch → ${on ? 'on' : 'off'}`);
      change({ zoomed: on });
      background(mine, async () => {
        const current = client;
        if (!current) return;
        await current.setZoom(currentSessionTarget(), on);
        if (stale(mine)) return;
        await topology?.refresh();
      });
    },

    capturePreviews(targets: string[]): void {
      const mine = generation;
      const current = client;
      if (!current || targets.length === 0 || suspended) return;
      void (async () => {
        try {
          const fresh = await current.capturePanes(targets);
          if (stale(mine) || suspended || fresh.size === 0) return;
          change({ previews: new Map([...state.previews, ...fresh]) });
        } catch {
          // Previews that will not read leave the sheet showing the ones it
          // opened with, which is the same thing it shows before any land.
          // Not worth a line of trouble over, and not the Connection's fault.
        }
      })();
    },

    async capturePaneText(): Promise<string> {
      const current = client;
      const pane = state.topology.activePane;
      if (!current) throw new Error('Not connected.');
      if (!pane) throw new Error('No active Pane.');
      say(`copying the text of ${pane.id}`);
      return current.capturePaneText(pane.id);
    },

    async paste(content: Paste, runLines: () => Promise<boolean>): Promise<void> {
      if (!canType()) throw new Error('The Connection changed.');
      const pane = state.topology.activePane;
      if (!pane) throw new Error('No active Pane.');
      const text =
        content.kind === 'text'
          ? content.text
          : shellQuote(await openDelivery('').upload(content.file, new AbortController().signal, () => {}));
      if (/[\r\n]/.test(text)) {
        const program = await openDelivery('').paneState(pane.id);
        if (program && !program.bracketedPaste && !(await runLines())) return;
      }
      if (!canType()) throw new Error('The Connection changed.');
      say(`pasting into ${pane.id} (${text.length} characters)`);
      if (text.length > 0) typedKey({ kind: 'paste', text, message: null }, pane.id);
    },

    clearPane(): void {
      if (!canType()) return;
      const pane = state.topology.activePane;
      if (!pane) return;
      say(`clearing ${pane.id}`);
      typedKey({ kind: 'clear' }, pane.id);
    },

    refreshSessions,

    dismissTrouble(): void {
      if (!state.trouble?.note) closedTrouble = state.trouble?.text ?? null;
      change({ trouble: null });
    },

    refreshTopology(): void {
      const mine = generation;
      if (suspended) return;
      say('re-reading the Topology for a sheet');
      background(mine, async () => {
        await topology?.refresh();
      });
    },

    reconnect(): void {
      if (closed) return;
      const { phase } = state;
      // A try that waits for its time is hurried; one that is running is not asked twice.
      const waitingForTry = phase.kind === 'reconnecting' && (nextTryAt(link) ?? 0) > clock.now();
      if (phase.kind !== 'disconnected' && !waitingForTry) return;
      say('reconnect asked for by the user');
      // Keep the notice visible while a manual try runs.
      link = retryNow(link, clock.now());
      stopWatching();
      replace({ kind: 'reconnecting' });
    },

    async acceptHostKey(): Promise<void> {
      if (closed || !state.keyChanged) return;
      const fingerprint = state.fingerprint;
      say('the user accepted the new Host key');
      await store.rememberFingerprint(host.id, fingerprint);
      if (closed || !state.keyChanged || state.fingerprint !== fingerprint) return;
      connection?.hostKeyAccepted?.();
      change({ keyChanged: false });
      followTopic();
      if (client && state.phase.kind === 'connected') {
        const mine = generation;
        sizing.attached();
        lanes.connected(client);
        reportColours();
        try { await settleAfterVerb(mine); }
        catch (error) {
          if (!stale(mine)) raiseTrouble(describeError(error));
        }
        if (state.arrived) await restorePlace(mine);
      }
    },

    heldInput(paneId: string, action: 'send' | 'compose' | 'discard'): boolean {
      if (closed) return false;
      if (action === 'send') return canType() && lanes.release(paneId);
      if (action === 'compose' && composer.draft(paneId).phase.kind === 'uploading') return false;
      const text = lanes.take(paneId);
      if (text === null) return false;
      if (action === 'compose') composer.edit(paneId, text + composer.draft(paneId).text);
      return true;
    },

    discardedInput(paneId: string, action: 'dismiss' | 'compose'): boolean {
      if (closed) return false;
      const active = state.topology.activePane?.id;
      if (action === 'compose' && (active === undefined || !composer.move(paneId, active))) return false;
      lanes.dismiss(paneId);
      return true;
    },

    showTab(tab: PlaceTab): number {
      shownTab = { token: ++tabTokens, tab };
      say(`the Web View shows ${tab.url}`);
      // A restore's Tab waits for the Web View that shows it to take it.
      notePlace();
      return shownTab.token;
    },

    updateTab(token: number, at: Pick<PlaceTab, 'page' | 'scrollY'>): void {
      if (shownTab?.token !== token) return;
      shownTab = { token, tab: { ...shownTab.tab, ...at } };
      notePlace();
    },

    leaveTab(token: number): void {
      if (shownTab?.token !== token) return;
      say(`the Web View left ${shownTab.tab.url}`);
      shownTab = null;
      notePlace();
    },

    view: viewFor,

    surfaceForPane(paneId: string, surface: PaneSurface | null, grid: Grid | null = null): void {
      if (closed) return;
      if (surface === null) {
        say(`Surface for ${paneId} left`);
        onScreen.delete(paneId);
        views.get(paneId)?.setSurface(null);
        change(paintedChange(paneId, false));
        return;
      }
      say(
        `Surface for ${paneId} arrived` +
          (grid ? `, having reported ${grid.cols}x${grid.rows}` : ', not yet reported') +
          (views.has(paneId) ? '' : '; no view for it yet') +
          (state.topology.panes.some((each) => each.id === paneId) ? '' : '; not in the Topology'),
      );
      // The grid is the Surface's own or nothing: a Surface that has not
      // reported yet says so as soon as it is laid out, and the grid the one
      // before it reported is not this one's.
      const blank = onScreen.get(paneId)?.surface !== surface;
      onScreen.set(paneId, { surface, grid });
      if (blank) change(paintedChange(paneId, false));
      const existing = views.get(paneId);
      if (!existing) {
        // Made from what is on screen, which is both halves at once.
        viewFor(paneId);
        return;
      }
      existing.setSurface(surface);
      if (grid) existing.reportGrid(grid);
    },

    paneGridReported(paneId: string, grid: Grid): void {
      if (closed) return;
      const shown = onScreen.get(paneId);
      if (shown) shown.grid = grid;
      const view = views.get(paneId);
      if (!view) say(`grid ${grid.cols}x${grid.rows} for ${paneId}, which has no view to paint`);
      view?.reportGrid(grid);
    },

    windowGridReported(grid: Grid, surface: Extent): void {
      if (closed) return;
      sizing.windowGridReported(grid, surface);
      change({ grid: sizing.stableGrid() });
    },

    containerLaidOut: (extent: Extent) => sizing.containerLaidOut(extent),
    spanningSurface: (present: boolean) => sizing.spanningSurface(present),
    cellReported: (cell: Extent) => sizing.cellReported(cell),
    sheetPresented: (open: boolean) => sizing.sheetPresented(open),

    lifecycleChanged(phase: LifecyclePhase): void {
      if (closed) return;
      if (phase === 'background') {
        // Nothing on the wire, nothing drawn, and no background task: whether
        // the socket survives suspension is iOS's decision, and the foreground
        // check is what answers it. See ADR 0007.
        say('app in the background; suspended');
        suspended = true;
        probe?.stop();
        composer.interrupt();
        for (const view of views.values()) view.setPaused(true);
        return;
      }
      // `inactive` is the moment between — a notification shade, the app
      // switcher — and means nothing has happened yet.
      if (phase !== 'active') return;
      if (!suspended) return;
      suspended = false;
      say('app active again; resumed');
      for (const view of views.values()) view.setPaused(false);

      const lost = state.phase.kind === 'disconnected' ? state.phase.reason : state.phase.kind === 'reconnecting' ? { kind: 'transport-lost' as const, detail: '' } : null;
      if (lost !== null) {
        // It died while nobody was looking. Coming back is the opportunity: a try at once, with the waits started over.
        if (!retries(lost)) return;
        say('app active again; trying the link at once');
        link = onEnd(UP, lost, clock.now());
        everConnected = true;
        stopWatching();
        replace({ kind: 'restoring' });
        return;
      }
      if (state.phase.kind !== 'connected') return;
      // Asked of tmux rather than assumed. A Surface that looks connected
      // after a suspension is a Surface that may be talking to nothing, and
      // only a reply can say which.
      const mine = generation;
      void askTmux('back from the background', control, 0, true).then((link) => {
        if (stale(mine) || state.phase.kind !== 'connected') return;
        if (link === 'cancelled') return;
        if (link === 'open') {
          say('the link survived the background');
          // Whatever another screen wrote meanwhile is not the phone's look.
          reportColours('session');
          return;
        }
        ended(mine, { kind: 'transport-lost', detail: 'The Connection did not survive the background' }, 'restoring');
      });
    },

    coloursChanged(next: PaneColours): void {
      if (colours?.foreground === next.foreground && colours.background === next.background) return;
      colours = next;
      coloured = new Set();
      reportColours();
    },

    overlaySurface(id: number, surface: OverlaySurface | null): void {
      keeper.surface(id, surface);
    },

    keyBindingsChanged(on: boolean): void {
      if (keyBindings === on) return;
      keyBindings = on;
      if (!on) {
        keyTablesRead = false;
        keeper.lost();
      }
      keyReader.forget();
      readKeyTables();
    },

    async close(): Promise<void> {
      if (closed) return;
      say('closed on purpose');
      closed = true;
      stopWatching();
      const unsent = lanes.close();
      if (unsent > 0) say(`${unsent} typed keys had not reached their Pane; discarded with the Attach`);
      leaveComposer();
      generation += 1;
      followTopic();
      stopHearingHostServer?.();
      sizing.dispose();
      onScreen.clear();
      listeners.clear();
      copyListeners.clear();
      state = { ...state, heldPick: null, pickFailure: null, phase: { kind: 'closed' }, typing: { kind: 'stopped', reason: null } };
      // Awaited, so that "this Session is gone" is true by the time this
      // resolves. The holder opens the next one on the strength of it.
      await teardown();
      await arrivalWrites;
    },
  };

  // Opened, not merely constructed: an Attach with a Session name and a Host
  // is already on its way, and a caller that had to remember to start it is a
  // caller that can forget to.
  void connect();

  return attach;
}

/** Types a Key into a Pane's Lane. */
function replay(input: PaneInput, key: Key): void {
  switch (key.kind) {
    case 'text':
      input.type(Uint8Array.from(key.bytes), key.gesture);
      return;
    case 'key':
      input.press(key.key);
      return;
    case 'paste':
      input.paste(key.text, key.message);
      return;
    case 'clear':
      input.clear();
      return;
    case 'binding':
      input.bind(key.keys);
      return;
  }
}

/** The Place a destination asks to go back to, when it is for the owner the destination names. */
function restoreFor(destination: SessionDestination): Place | null {
  const restore = destination.restore ?? null;
  return restore && sameOwner(restore.owner, placeOwner(destination.topic?.id ?? null, destination.sessionName)) ? restore : null;
}

function describeOwner(owner: PlaceOwner): string {
  return owner.kind === 'topic' ? `Topic ${owner.topicId}` : `Session ${owner.session}`;
}

/** The Place's Window: by tmux's id, else by index and name, as Reopen makes it again. */
function placeWindow(windows: readonly Window[], wanted: Place['window']): Window | undefined {
  if (!wanted) return undefined;
  return windows.find((window) => window.id === wanted.id)
    ?? windows.find((window) => window.index === wanted.index && window.name === wanted.name);
}
