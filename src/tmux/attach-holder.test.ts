import type { Host } from '@/storage/records';
import { createComposer } from '@/composer/composer';
import { DEFAULT_INTENT, type KeyboardIntent, type KeyboardSnapshot } from '@/domain/keyboard';
import { typingOf } from '@/domain/typing';
import type { TopicId } from '@/topics/environment';

import type { Attach, AttachState, LifecyclePhase } from './attach';
import { createAttachHolder, type AttachRequest, type SubscribeKeyboard } from './attach-holder';
import type { PaneColours } from './commands';
import { sessionSwitch } from './session-switch';
import { EMPTY_TOPOLOGY } from './topology';

const host = (id: string): Host => ({
  id,
  displayName: id,
  address: '10.0.0.2',
  port: 22,
  identityId: 'identity-1',
});

/** An Attach that records what was done to it and nothing else. */
function fakeAttach(options: AttachRequest & { colours: PaneColours | null }, log: string[], ends: (() => void)[] = []): Attach {
  let phase: AttachState['phase'] = { kind: 'connecting' };
  ends.push(() => { phase = { kind: 'disconnected', reason: { kind: 'session-ended', detail: 'The Session ended' } }; });
  let destination = options.destination;
  let keyboard: KeyboardIntent = options.keyboard ?? DEFAULT_INTENT;
  log.push(`open ${options.host.id}:${options.destination.sessionName}`);
  const state = (): AttachState => ({
    phase,
    typing: typingOf({ phase, switching: false, keyChanged: false }),
    keyboard,
    step: 'connecting',
    painted: new Set(),
    paintedOnce: false,
    link: { kind: 'up' },
    sessionName: destination.sessionName,
    sessionId: null,
    topic: destination.topic ? { id: destination.topic.id, view: { kind: 'loading', last: destination.topic.seed } } : null,
    fingerprint: '',
    keyChanged: false,
    topology: EMPTY_TOPOLOGY,
    arrived: false,
    sessions: null,
    previews: new Map(),
    heldPick: null, pickFailure: null, trouble: null,
    zoomed: options.zoomed,
    grid: null,
    scrolled: null,
    mouseTracking: false,
    typedForNew: [],
    frontMake: null,
    makeAhead: false,
    staysOnPane: false,
    rowInSight: null,
    overlay: null,
    alternate: false,
    input: [],
  });

  return {
    hostId: options.host.id,
    hostName: options.host.displayName,
    composer: createComposer(() => { throw new Error('no composer destination here'); }),
    state,
    subscribe: () => () => {},
    onCopied: () => () => {},
    switchSession: async (next) => {
      // As the real one: with no Connection, only the Session it was on is taken, and it stays disconnected.
      if (phase.kind === 'disconnected' && next.sessionName !== destination.sessionName) throw new Error('not connected');
      destination = next;
      if (phase.kind !== 'disconnected') phase = { kind: 'connected' };
    },
    cancelPick: () => {},
    selectWindow: async () => 'now',
    selectPane: () => 'nothing',
    selectPaneToward: () => {},
    split: () => Promise.resolve(),
    newWindow: () => Promise.resolve(),
    setKeyboard: (intent) => {
      keyboard = intent;
    },
    settleOpen: (intent) => {
      if (keyboard === 'onOpen') keyboard = intent;
    },
    physicalKeyboardLeft: () => log.push(`keyboard ${options.destination.sessionName} physical keyboard left`),
    setZoom: () => {},
    swipeMake: () => false,
    showMake: () => {},
    capturePreviews: () => {},
    capturePaneText: () => Promise.resolve(''),
    paste: () => Promise.resolve(),
    clearPane: () => {},
    refreshSessions: () => {},
    refreshTopology: () => {},
    dismissTrouble: () => {},
    refreshTopic: () => {},
    terminalFocused: () => () => {},
    chatViewShown: () => {},
    movedIntoTopic: () => {},
    showTopic: () => () => {},
    reconnect: () => {
      log.push(`reconnect ${options.host.id}:${destination.sessionName}`);
      phase = { kind: 'reconnecting' };
    },
    acceptHostKey: () => Promise.resolve(),
    heldInput: () => false,
    discardedInput: () => false,
    showTab: () => 0,
    updateTab: () => {},
    leaveTab: () => {},
    view: () => {
      throw new Error('no views here');
    },
    overlaySurface: () => {},
    surfaceForPane: () => {},
    paneGridReported: () => {},
    windowGridReported: () => {},
    containerLaidOut: () => {},
    spanningSurface: () => {},
    cellReported: () => {},
    sheetPresented: () => {},
    keyBindingsChanged: (on) => log.push(`key bindings ${options.destination.sessionName} ${on}`),
    coloursChanged: (colours) => log.push(`colours ${options.destination.sessionName} ${colours.background}`),
    lifecycleChanged: (next: LifecyclePhase) =>
      log.push(`lifecycle ${options.destination.sessionName} ${next}`),
    close: () => {
      log.push(`close ${options.host.id}:${options.destination.sessionName}`);
      phase = { kind: 'closed' };
      return Promise.resolve();
    },
  };
}

function holderOn() {
  const log: string[] = [];
  const seen: (string | null)[] = [];
  const lastPlace = {
    forgetLastPlace: () => {
      log.push('forget Last Place');
      return Promise.resolve();
    },
  };
  /** Ends the Session under each Attach opened, in order: tmux's bare `%exit`. */
  const ends: (() => void)[] = [];
  const holder = createAttachHolder((options) => fakeAttach(options, log, ends), lastPlace);
  holder.subscribe((attach) => seen.push(attach ? attach.state().sessionName : null));
  return { holder, log, seen, ends };
}

describe('a Session pick in the Attach holder', () => {
  const request = (id: string, sessionName: string): AttachRequest => ({
    host: host(id), destination: { sessionName, topic: null }, zoomed: true,
  });

  it('starts no switch on a cold open or another pick of the same Session', async () => {
    const { holder } = holderOn();
    const move = sessionSwitch(holder);
    const first = await holder.open(request('a', 'work'));
    expect(move.snapshot().phase).toBe('idle');
    expect(await holder.open(request('a', 'work'))).toBe(first);
    expect(move.snapshot().phase).toBe('idle');
  });

  it('opens the current Session from Home while the Host reconnects', async () => {
    const { holder } = holderOn();
    const first = await holder.open(request('a', 'work'));
    first.reconnect();
    expect(first.state().typing).toEqual({ kind: 'waiting', for: 'reconnecting' });
    first.subscribe = () => { throw new Error('Home waited for a Session it already holds'); };
    expect(await holder.open(request('a', 'work'))).toBe(first);
    expect(sessionSwitch(holder).snapshot().phase).toBe('idle');
  });

  it('keeps the pick from the sheet while changing Session on the same Host', async () => {
    const { holder } = holderOn();
    const first = await holder.open(request('a', 'work'));
    await holder.open(request('a', 'work'));
    const move = sessionSwitch(holder);
    const token = move.pick();
    const origin = { attach: first, sessionName: 'work', topicId: null, switchToken: token };
    const next = await holder.open({ ...request('a', 'play'), origin });
    expect(next).toBe(first);
    expect(move.snapshot()).toMatchObject({ token, confirmed: true });
    await holder.disconnect();
    expect(move.snapshot().phase).toBe('idle');
  });

  it('holds across the gap between Hosts even with the same Session name', async () => {
    const { holder } = holderOn();
    await holder.open(request('a', 'work'));
    const move = sessionSwitch(holder);
    const opening = holder.open(request('b', 'work'));
    expect(holder.current()).toBeNull();
    expect(move.snapshot()).toMatchObject({ phase: 'dim', confirmed: false });
    expect(move.input({ kind: 'bytes', bytes: Uint8Array.of(97) })).toBe(true);
    const token = move.snapshot().token;
    expect((await opening).hostId).toBe('b');
    expect(move.snapshot()).toMatchObject({ token, confirmed: true, lost: null });
    await holder.disconnect();
    expect(move.snapshot().lost?.count).toBe(1);
  });

  it('will not give an old request the keys for a more recent pick', async () => {
    const { holder } = holderOn();
    const first = await holder.open(request('a', 'work'));
    const move = sessionSwitch(holder);
    const origin = { attach: first, sessionName: 'work', topicId: null, switchToken: move.pick() };
    const token = move.pick();
    await expect(holder.open({ ...request('b', 'play'), origin })).rejects.toThrow('no longer current');
    expect(holder.current()).toBe(first);
    expect(move.owns(token)).toBe(true);
    move.cancel(token);
  });

  it('cancels the pick and propagates a refusal from the current Attach', async () => {
    const { holder } = holderOn();
    const first = await holder.open(request('a', 'work'));
    await holder.open(request('a', 'work'));
    const failure = new Error('Session gone');
    jest.spyOn(first, 'switchSession').mockRejectedValueOnce(failure);
    await expect(holder.open(request('a', 'play'))).rejects.toBe(failure);
    expect(sessionSwitch(holder).snapshot().phase).toBe('idle');
  });
});

describe('the keyboard of a Pane the phone made', () => {
  const open = { host: host('a'), zoomed: true } as const;

  it('opens a new Attach with the keyboard up', async () => {
    const { holder } = holderOn();

    const attach = await holder.open({ ...open, destination: { sessionName: 'work', topic: null }, keyboard: 'up' });

    expect(attach.state().keyboard).toBe('up');
  });

  it('leaves the keyboard to the first feed for a Session that the phone did not make', async () => {
    const { holder } = holderOn();

    const attach = await holder.open({ ...open, destination: { sessionName: 'work', topic: null } });

    expect(attach.state().keyboard).toBe('onOpen');
  });

  it('starts the Session it switches to on the open, not on the keyboard of the Session before it', async () => {
    const { holder } = holderOn();
    await holder.open({ ...open, destination: { sessionName: 'work', topic: null } });
    // Connected, as an Attach is once a Session was switched to.
    const attach = await holder.open({ ...open, destination: { sessionName: 'work', topic: null } });
    attach.setKeyboard('down');

    await holder.open({ ...open, destination: { sessionName: 'play', topic: null } });
    expect(attach.state().keyboard).toBe('onOpen');

    await holder.open({ ...open, destination: { sessionName: 'more', topic: null }, keyboard: 'up' });
    expect(attach.state().keyboard).toBe('up');
  });

  it('raises it on the Attach it reuses, after the switch', async () => {
    const { holder } = holderOn();
    await holder.open({ ...open, destination: { sessionName: 'work', topic: null } });
    // Connected, as an Attach is once a Session was switched to.
    const attach = await holder.open({ ...open, destination: { sessionName: 'work', topic: null } });

    await holder.open({ ...open, destination: { sessionName: 'play', topic: null }, keyboard: 'up' });

    expect(attach.state().keyboard).toBe('up');
  });

  it('does not raise it when the request is refused', async () => {
    const { holder, log } = holderOn();
    const first = await holder.open({ ...open, destination: { sessionName: 'work', topic: null } });
    log.length = 0;

    await expect(
      holder.open({
        ...open,
        destination: { sessionName: 'play', topic: null },
        keyboard: 'up',
        origin: { attach: null, sessionName: 'elsewhere', topicId: null },
      }),
    ).rejects.toThrow();

    expect(log).toEqual([]);
    expect(first.state().keyboard).toBe('onOpen');
  });
});

describe('the Theme’s colours', () => {
  it('gives them to the Attach held now and to every one opened after', async () => {
    const log: string[] = [];
    const holder = createAttachHolder((options) => {
      log.push(`open ${options.destination.sessionName} with ${options.colours?.background ?? 'none'}`);
      return fakeAttach(options, log);
    }, { forgetLastPlace: () => Promise.resolve() });
    await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
    holder.coloursChanged({ foreground: '#657b83', background: '#fdf6e3' });
    await holder.open({ host: host('b'), destination: { sessionName: 'play', topic: null }, zoomed: true });

    expect(log.filter((line) => line.includes('#') || line.includes('none'))).toEqual([
      'open work with none', 'colours work #fdf6e3', 'open play with #fdf6e3',
    ]);
  });
});

it('gives the toggle of tmux key bindings to the Attach held now and to every one opened after', async () => {
  const log: string[] = [];
  const holder = createAttachHolder((options) => {
    log.push(`open ${options.destination.sessionName} ${options.keyBindings}`);
    return fakeAttach(options, log);
  }, { forgetLastPlace: () => Promise.resolve() });
  await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
  holder.keyBindingsChanged(true);
  await holder.open({ host: host('b'), destination: { sessionName: 'play', topic: null }, zoomed: true });

  expect(log.filter((line) => / (true|false)$/.test(line))).toEqual([
    'open work false', 'key bindings work true', 'open play true',
  ]);
});

describe('the one Attach the app holds', () => {
  it('opens a Session when nothing is attached', async () => {
    const { holder, log } = holderOn();
    await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });

    expect(log).toEqual(['open a:work']);
    expect(holder.current()?.state().sessionName).toBe('work');
  });

  it('closes the attached Session before opening another', async () => {
    const { holder, log } = holderOn();
    await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
    await holder.open({ host: host('a'), destination: { sessionName: 'play', topic: null }, zoomed: true });

    // The order is the point: two Connections to account for is exactly what
    // holding one at a time is meant to avoid.
    // Opening another is not a Disconnect: the Last Place is kept until the
    // new Session arrives and replaces it.
    expect(log).toEqual(['open a:work', 'close a:work', 'open a:play']);
  });

  it('does the same for a Session on another Host', async () => {
    const { holder, log } = holderOn();
    await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
    await holder.open({ host: host('b'), destination: { sessionName: 'work', topic: null }, zoomed: true });

    expect(log).toEqual(['open a:work', 'close a:work', 'open b:work']);
  });

  it('opens nothing for the Session that is already attached', async () => {
    const { holder, log } = holderOn();
    const first = await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
    const again = await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });

    expect(again).toBe(first);
    expect(log).toEqual(['open a:work']);
  });

  it('opens again for a Session that was closed under it', async () => {
    const { holder, log } = holderOn();
    const first = await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
    await first.close();
    log.length = 0;

    await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });

    expect(log).toEqual(['close a:work', 'open a:work']);
  });

  it('ends it on purpose when asked, and holds nothing afterwards', async () => {
    const { holder, log, seen } = holderOn();
    await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
    await holder.disconnect();

    expect(log).toEqual(['open a:work', 'close a:work', 'forget Last Place']);
    expect(holder.current()).toBeNull();
    expect(seen).toEqual([null, 'work', null]);
  });

  it('ends the Attach of a Host that is turned off, and leaves the Attach of another Host', async () => {
    const { holder, log } = holderOn();
    await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });

    await holder.disconnectHost('b');
    expect(holder.current()).not.toBeNull();

    await holder.disconnectHost('a');
    expect(holder.current()).toBeNull();
    expect(log).toEqual(['open a:work', 'close a:work', 'forget Last Place']);
  });

  it('has nothing to disconnect when nothing is attached', async () => {
    const { holder, log } = holderOn();
    await holder.disconnect();
    expect(log).toEqual([]);
  });
});

describe('a Session that ended under the Attach', () => {
  const topic = { id: 'topic-1' as TopicId, seed: null };

  it('is opened again on the same Attach, at the destination asked for', async () => {
    const { holder, log, ends } = holderOn();
    const first = await holder.open({ host: host('a'), destination: { sessionName: 'My Obsidian', topic: null }, zoomed: true });
    ends[0]();

    const again = await holder.open({ host: host('a'), destination: { sessionName: 'My Obsidian', topic }, zoomed: true });

    expect(again).toBe(first);
    expect(again.state().topic?.id).toBe('topic-1');
    expect(again.state().phase.kind).toBe('reconnecting');
    expect(log).toEqual(['open a:My Obsidian', 'reconnect a:My Obsidian']);
  });

  it('is closed for another Session, which opens new', async () => {
    const { holder, log, ends } = holderOn();
    await holder.open({ host: host('a'), destination: { sessionName: 'My Obsidian', topic: null }, zoomed: true });
    ends[0]();

    await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });

    expect(log).toEqual(['open a:My Obsidian', 'close a:My Obsidian', 'open a:work']);
  });
});

describe('the app’s lifecycle', () => {
  it('forwards it to whatever is attached', async () => {
    const { holder, log } = holderOn();
    await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
    log.length = 0;

    holder.lifecycleChanged('background');
    holder.lifecycleChanged('active');

    expect(log).toEqual(['lifecycle work background', 'lifecycle work active']);
  });

  it('is nobody’s business when nothing is attached', () => {
    const { holder, log } = holderOn();
    holder.lifecycleChanged('background');
    expect(log).toEqual([]);
  });
});


describe('reuse after an in-place Session switch', () => {
  it('uses the current Session instead of the first Session name', async () => {
    const { holder, log } = holderOn();
    const first = await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
    await first.switchSession({ sessionName: 'play', topic: null });
    const again = await holder.open({ host: host('a'), destination: { sessionName: 'play', topic: null }, zoomed: true });
    expect(again).toBe(first);
    expect(log).toEqual(['open a:work']);
    await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
    expect(first.state().sessionName).toBe('work');
    expect(log).toEqual(['open a:work']);
  });

  it('refuses a saved form result after its original Attach has changed', async () => {
    const { holder } = holderOn();
    const first = await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
    const replacement = await holder.open({ host: host('b'), destination: { sessionName: 'other', topic: null }, zoomed: true });
    await expect(holder.open({ host: host('a'), destination: { sessionName: 'made', topic: null }, zoomed: true,
      origin: { attach: first, sessionName: 'work', topicId: 'a' } })).rejects.toThrow('Session or Topic changed');
    expect(holder.current()).toBe(replacement);
  });
});


it('opens only the newest pick while the old Attach closes', async () => {
  const { holder, log } = holderOn();
  const pick = (id: string) => holder.open({ host: host(id), destination: { sessionName: id, topic: null }, zoomed: true });
  const first = await pick('a');
  let release!: () => void;
  first.close = () => new Promise<void>((resolve) => { release = resolve; });
  const second = expect(pick('b')).rejects.toThrow('no longer current');
  const third = expect(pick('c')).rejects.toThrow('no longer current');
  const newest = pick('d');
  expect(holder.current()).toBeNull();
  release();
  await Promise.all([second, third, newest]);
  expect(holder.current()?.hostId).toBe('d');
  expect(log).toEqual(['open a:a', 'open d:d']);
});

it('finishes a switch already sent and skips the pick replaced while it ran', async () => {
  const { holder } = holderOn();
  const pick = (sessionName: string) => holder.open({ host: host('a'), destination: { sessionName, topic: null }, zoomed: true });
  const attached = await pick('work');
  await pick('work');
  let release!: () => void;
  const switchSession = attached.switchSession;
  const switches = jest.spyOn(attached, 'switchSession').mockImplementationOnce((next) =>
    new Promise((resolve) => { release = () => resolve(switchSession(next)); }));
  const first = expect(pick('first')).rejects.toThrow('no longer current');
  const middle = expect(pick('middle')).rejects.toThrow('no longer current');
  const last = pick('last');
  release();
  await Promise.all([first, middle, last]);
  expect(switches.mock.calls.map(([next]) => next.sessionName)).toEqual(['first', 'last']);
  expect(attached.state().sessionName).toBe('last');
});

it('does not open a Session after Disconnect during replacement', async () => {
  const { holder } = holderOn();
  const first = await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
  let release!: () => void;
  first.close = () => new Promise<void>((resolve) => { release = resolve; });
  const second = holder.open({ host: host('b'), destination: { sessionName: 'next', topic: null }, zoomed: true });
  const disconnecting = holder.disconnect();
  release();
  await disconnecting;
  await expect(second).rejects.toThrow('disconnected before');
  expect(holder.current()).toBeNull();
});

it('refuses a form opened over an Attach that no longer exists', async () => {
  const { holder } = holderOn();
  await expect(holder.open({ host: host('a'), destination: { sessionName: 'made', topic: null }, zoomed: true,
    origin: { attach: null, sessionName: null, topicId: 'a' } })).rejects.toThrow('Session or Topic changed');
  expect(holder.current()).toBeNull();
});


it('refuses an open until Disconnect has closed and forgotten Last Place', async () => {
  const log: string[] = [];
  let finishForget!: () => void;
  const holder = createAttachHolder((request) => fakeAttach(request, log), {
    forgetLastPlace: () => new Promise<void>((resolve) => { finishForget = resolve; }),
  });
  const first = await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
  let finishClose!: () => void;
  first.close = () => new Promise<void>((resolve) => { finishClose = resolve; });
  const ending = holder.disconnect();
  await Promise.resolve();
  const next = { host: host('b'), destination: { sessionName: 'next', topic: null }, zoomed: true };
  await expect(holder.open(next)).rejects.toThrow('disconnected');
  finishClose();
  await Promise.resolve();
  await expect(holder.open(next)).rejects.toThrow('disconnected');
  expect(holder.current()).toBeNull();
  finishForget();
  await ending;
  await holder.open(next);
  expect(holder.current()?.hostId).toBe('b');
});

it('refuses a cancelled delivery before closing its current Attach', async () => {
  const { holder, log } = holderOn();
  const first = await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
  await expect(holder.open({ host: host('b'), destination: { sessionName: 'next', topic: null }, zoomed: true,
    isCurrent: () => false })).rejects.toThrow('no longer current');
  expect(holder.current()).toBe(first);
  expect(log).toEqual(['open a:work']);
});

it('refuses a delivery cancelled while the previous Attach closes', async () => {
  const { holder, log } = holderOn();
  const first = await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
  let release!: () => void;
  first.close = () => new Promise<void>((resolve) => { release = resolve; });
  let current = true;
  const next = holder.open({ host: host('b'), destination: { sessionName: 'next', topic: null }, zoomed: true,
    isCurrent: () => current });
  current = false;
  release();
  await expect(next).rejects.toThrow('no longer current');
  expect(holder.current()).toBeNull();
  expect(log).toEqual(['open a:work']);
});

it('accepts a form from a plain Session and refuses it after that Session changes', async () => {
  const { holder } = holderOn();
  const first = await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
  const origin = { attach: first, sessionName: 'work', topicId: null };
  const made = { host: host('a'), destination: { sessionName: 'made', topic: null }, zoomed: true, origin };
  await holder.open(made);
  expect(holder.current()?.state().sessionName).toBe('made');
  await expect(holder.open(made)).rejects.toThrow('Session or Topic changed');
});

it('does not retain delivery guards in the new Attach', async () => {
  const create = jest.fn((request: AttachRequest & { colours: PaneColours | null }) => fakeAttach(request, []));
  const holder = createAttachHolder(create, { forgetLastPlace: async () => {} });
  const request = { host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true };
  await holder.open({ ...request, origin: { attach: null, sessionName: null, topicId: null }, isCurrent: () => true });
  expect(create).toHaveBeenCalledWith({ ...request, colours: null, keyBindings: false });
});

describe('a physical keyboard that leaves', () => {
  const open = { host: host('a'), zoomed: true } as const;
  const at = (physical: KeyboardSnapshot['physical'], confirmed = true): KeyboardSnapshot => ({ physical, confirmed, software: null });

  /** A holder that hears the keyboard through a fake in place of the native module. */
  function holderHearing() {
    const log: string[] = [];
    let heard: Parameters<SubscribeKeyboard>[0] | undefined;
    const holder = createAttachHolder(
      (options) => fakeAttach(options, log),
      { forgetLastPlace: () => Promise.resolve() },
      undefined,
      (listener) => { heard = listener; return () => { heard = undefined; }; },
    );
    const says = (before: KeyboardSnapshot['physical'], now: KeyboardSnapshot['physical']) => heard?.(at(now), at(before));
    const hears = (now: KeyboardSnapshot, before: KeyboardSnapshot) => heard?.(now, before);
    return { holder, log, says, hears };
  }

  it('tells the Attach it holds, once, when a keyboard in use is no longer', async () => {
    const { holder, log, says } = holderHearing();
    await holder.open({ ...open, destination: { sessionName: 'work', topic: null } });
    log.length = 0;

    says('inUse', 'absent');

    expect(log).toEqual(['keyboard work physical keyboard left']);
  });

  it.each([
    ['inUse', 'inUse'],
    ['absent', 'inUse'],
    ['absent', 'absent'],
    ['unknown', 'absent'],
    ['unknown', 'inUse'],
  ] as const)('tells it nothing for %s then %s', async (before, now) => {
    const { holder, log, says } = holderHearing();
    await holder.open({ ...open, destination: { sessionName: 'work', topic: null } });
    log.length = 0;

    says(before, now);

    expect(log).toEqual([]);
  });

  it('tells it nothing when iOS shows that a keyboard only a check reported was never there', async () => {
    const { holder, log, hears } = holderHearing();
    await holder.open({ ...open, destination: { sessionName: 'work', topic: null } });
    log.length = 0;

    hears(at('absent', false), at('inUse', false));

    expect(log).toEqual([]);
  });

  it('has nobody to tell while nothing is attached', () => {
    const { says } = holderHearing();
    expect(() => says('inUse', 'absent')).not.toThrow();
  });
});

it('cancels the old Window pick as soon as the user asks for another Session', async () => {
  const { holder } = holderOn();
  const first = await holder.open({ host: host('a'), destination: { sessionName: 'work', topic: null }, zoomed: true });
  const state = first.state();
  jest.spyOn(first, 'state').mockReturnValue({
    ...state,
    heldPick: { target: { kind: 'window', id: '@4' }, label: 'logs', serverPid: 12, since: 0 },
  });
  const cancel = jest.spyOn(first, 'cancelPick');
  const next = holder.open({ host: host('a'), destination: { sessionName: 'next', topic: null }, zoomed: true });
  expect(cancel).toHaveBeenCalledTimes(1);
  await next;
});
