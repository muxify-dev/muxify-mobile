import { silentLog, speakingAs, type Log } from '@/diagnostics/log';
import { DEFAULT_INTENT, physicalKeyboardLeft, type KeyboardSnapshot } from '@/domain/keyboard';
import type { Host } from '@/storage/records';
import type { HostStore } from '@/storage/store';

import type { Attach, LifecyclePhase, SessionDestination } from './attach';
import type { PaneColours } from './commands';
import { beginPick, cancelPick, finishPick, moveToPick, requireCurrent, waitingForLink, waitForLink } from './session-pick';
import { sessionSwitch } from '@/tmux/session-switch';

export interface AttachOrigin {
  attach: Attach | null;
  sessionName: string | null;
  topicId: string | null;
  switchToken?: symbol;
  tappedAt?: number;
  pick?: AbortController;
}

export function captureAttachOrigin(attach: Attach | null): AttachOrigin {
  const state = attach?.state();
  return { attach, sessionName: state?.sessionName ?? null, topicId: state?.topic?.id ?? null };
}

/** What opening a Session needs. Everything else the Attach works out itself. */
export interface AttachRequest {
  host: Host;
  destination: SessionDestination;
  origin?: AttachOrigin;
  isCurrent?: () => boolean;
  /** The Zoom preference at the moment it is opened. */
  zoomed: boolean;
  /** Set when the phone made the Pane this opens on: the keyboard comes up on it. */
  keyboard?: 'up';
}

/** How the holder hears the keyboard: `listener` is called with each snapshot and the one before it. */
export type SubscribeKeyboard = (listener: (now: KeyboardSnapshot, before: KeyboardSnapshot) => void) => () => void;

export interface AttachHolder {
  /** The attached Session, or null when nothing is. */
  current(): Attach | null;
  /**
   * Reuses the Attach on the same Host when it is connected, or when it is on
   * the Session asked for, and reconnects it if it is disconnected. Otherwise
   * closes it before opening another.
   */
  open(request: AttachRequest): Promise<Attach>;
  /**
   * Ends it on purpose. It does not come back on its own, and the Last Place
   * is forgotten, so the next cold start does not bring it back either.
   */
  disconnect(): Promise<void>;
  /** `disconnect()` when the attached Session is on this Host, else nothing. For a Host turned off. */
  disconnectHost(hostId: string): Promise<void>;
  /** Called whenever the attached Session changes, including to none. */
  subscribe(listener: (attach: Attach | null) => void): () => void;
  /** React Native's app-state, forwarded as a fact. The Attach decides. */
  lifecycleChanged(phase: LifecyclePhase): void;
  /** The Theme in use, given to the Attach held now and to every one opened after. */
  coloursChanged(colours: PaneColours): void;
  /** The toggle of tmux key bindings, given to the Attach held now and to every one opened after. */
  keyBindingsChanged(on: boolean): void;
}

/**
 * The one Attach the app holds.
 *
 * A Connection belongs to the app, not to a screen. Going Home is navigation
 * and leaves the Session attached; what ends an Attach is the user
 * disconnecting, another Session being opened, or a transport that was lost
 * and could not be restored. See ADR 0007.
 *
 * **One at a time**, which is the one place Muxify deliberately does less than
 * `remux` — it holds a collection. The slot is shaped so a collection could
 * replace it later without the Attach module changing at all: nothing here
 * reaches inside an Attach, and an Attach knows nothing about this.
 *
 * **The app's lifecycle is forwarded as a fact, not as an instruction.** What
 * background and foreground *mean* is the Attach's policy; this only knows
 * which Attach to tell. The keyboard is the same: when a physical keyboard
 * stops being in use, the Attach held now is told once (ADR 0039).
 */
export function createAttachHolder(
  open: (request: Pick<AttachRequest, 'host' | 'destination' | 'zoomed' | 'keyboard'> & { tappedAt?: number; colours: PaneColours | null; keyBindings: boolean }) => Attach,
  lastPlace: Pick<HostStore, 'forgetLastPlace'>,
  log: Log = silentLog,
  subscribeKeyboard?: SubscribeKeyboard,
): AttachHolder {
  let current: Attach | null = null;
  let opening = false;
  let revision = 0;
  let pendingClose: Promise<void> | null = null;
  let disconnecting: Promise<void> | null = null;
  let colours: PaneColours | null = null;
  let keyBindings = false;
  const listeners = new Set<(attach: Attach | null) => void>();
  const say = speakingAs(log, 'holder');

  subscribeKeyboard?.((now, before) => {
    if (!physicalKeyboardLeft(before, now)) return;
    say('physical keyboard left');
    current?.physicalKeyboardLeft();
  });

  function publish(): void {
    for (const listener of [...listeners]) listener(current);
  }

  async function disconnect(): Promise<void> {
    if (disconnecting) return disconnecting;
    revision += 1;
    cancelPick(holder);
    sessionSwitch(holder).cancel();
    const attached = current;
    const closing = pendingClose;
    if (!attached && !closing) return;
    current = null;
    disconnecting = Promise.resolve().then(async () => {
      if (attached) {
        say(`disconnect ${attached.hostName}:${attached.state().sessionName}`);
        await attached.close();
      } else {
        await closing;
      }
      await lastPlace.forgetLastPlace();
    });
    publish();
    try { await disconnecting; } finally { disconnecting = null; }
  }

  async function deliver(request: AttachRequest, signal?: AbortSignal): Promise<Attach> {
    if (opening || disconnecting) throw new Error('A Session is already being opened or disconnected.');
    opening = true;
    const mine = revision;
    let token = request.origin?.switchToken;
    try {
      if (request.isCurrent && !request.isCurrent()) throw new Error('This Session request is no longer current.');
      const origin = request.origin;
      const state = current?.state();
      if (origin && (current !== origin.attach || (!origin.pick &&
          ((state?.sessionName ?? null) !== origin.sessionName || (state?.topic?.id ?? null) !== origin.topicId)))) {
        throw new Error('The attached Session or Topic changed. Open the Session from Home.');
      }
      const attached = current;
      if (attached && (token || attached.hostId !== request.host.id || state?.sessionName !== request.destination.sessionName)) {
        const transition = sessionSwitch(holder);
        if (token && !transition.owns(token)) throw new Error('This Session request is no longer current.');
        if (!token) transition.pick(origin?.tappedAt);
        token = transition.claim();
      }
      const confirm = (target: Attach) => {
        if (!token) return;
        if (current !== target || mine !== revision || (request.isCurrent && !request.isCurrent())) {
          sessionSwitch(holder).cancel(token);
        } else {
          sessionSwitch(holder).confirm(token, target, request.destination.sessionName);
        }
      };
      // Home can show the Session it already holds while the link reconnects.
      const sameSession = state?.sessionName === request.destination.sessionName;
      if (attached && signal && attached.hostId === request.host.id && !sameSession && waitingForLink(attached.state())) {
        await waitForLink(attached, signal);
        if (request.isCurrent && !request.isCurrent()) throw new Error('This Session request is no longer current.');
      }
      if (attached && attached.hostId === request.host.id && attached.state().phase.kind !== 'closed' &&
          (attached.state().phase.kind === 'connected' || attached.state().sessionName === request.destination.sessionName)) {
        await attached.switchSession(request.destination);
        if (signal) requireCurrent(signal);
        // Opening the Session the Attach lost is the user asking for it again.
        // The same Attach reconnects, so its Drafts and held keys stay.
        if (attached.state().phase.kind === 'disconnected') attached.reconnect();
        // A new open of the Session: the Intent of the Session before it is not this one's.
        attached.setKeyboard(request.keyboard ?? DEFAULT_INTENT);
        confirm(attached);
        return attached;
      }

      // Closed *first*, and awaited: two Connections to account for is exactly
      // what holding one at a time is meant to avoid, and a Host that sees the
      // new one before the old one has gone is a Host with two Clients sizing
      // the same Session.
      if (attached) {
        say(`open ${request.host.displayName}:${request.destination.sessionName}: closing ${attached.hostName}:${attached.state().sessionName} first`);
        current = null;
        publish();
        pendingClose = attached.close();
        try { await pendingClose; } finally { pendingClose = null; }
      } else {
        say(`open ${request.host.displayName}:${request.destination.sessionName}`);
      }

      if (mine !== revision) throw new Error('The Attach was disconnected before the Session opened.');
      if (request.isCurrent && !request.isCurrent()) throw new Error('This Session request is no longer current.');
      if (signal) requireCurrent(signal);
      const next = open({ tappedAt: origin?.tappedAt, host: request.host, destination: request.destination, zoomed: request.zoomed, keyboard: request.keyboard, colours, keyBindings });
      current = next;
      publish();
      confirm(next);
      return next;
    } catch (error) {
      if (token) sessionSwitch(holder).cancel(token);
      throw error;
    } finally { opening = false; }
  }

  const holder: AttachHolder = {
    current: () => current,

    async open(request: AttachRequest): Promise<Attach> {
      if (disconnecting) throw new Error('A Session is being disconnected.');
      // A late form result still needs its exact origin. A pick can follow an
      // earlier switch on the same Attach, even if its Session already changed.
      if (request.origin && !request.origin.pick) return deliver(request);
      const pick = request.origin?.pick ?? beginPick(holder);
      try {
        return await moveToPick(holder, pick.signal, () => deliver(request, pick.signal));
      } finally {
        if (!request.origin?.pick) finishPick(holder, pick);
      }
    },

    disconnect,

    async disconnectHost(hostId: string): Promise<void> {
      if (current?.hostId === hostId) await disconnect();
    },

    subscribe(listener: (attach: Attach | null) => void): () => void {
      listeners.add(listener);
      listener(current);
      return () => {
        listeners.delete(listener);
      };
    },

    lifecycleChanged(phase: LifecyclePhase): void {
      say(`app ${phase}${current ? '' : ', nothing attached'}`);
      current?.lifecycleChanged(phase);
    },

    coloursChanged(next: PaneColours): void {
      colours = next;
      current?.coloursChanged(next);
    },

    keyBindingsChanged(on: boolean): void {
      keyBindings = on;
      current?.keyBindingsChanged(on);
    },
  };
  return holder;
}
