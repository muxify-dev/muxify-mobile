import { systemClock, type Clock, type Timer } from '@/lib/clock';
import type { TypedPart } from '@/lib/terminal-input';
import { bytesToUtf8 } from '@/lib/utf8';
import { createPaneSwitch, type PaneSwitch } from '@/tmux/native-control';
import type { Attach } from './attach';
import type { AttachHolder } from './attach-holder';
import { shownPanes } from './topology';

interface Picture {
  since: number | null;
  phase: 'idle' | 'dim' | 'loading';
  token: symbol | null;
  lost: { count: number; at: number } | null;
  confirmed: boolean;
}

interface Decision {
  actions: string[];
  release?: string;
  limitMs: number;
  expiryMs: number;
}

function step(core: PaneSwitch, event: string, facts = {}): Decision {
  return JSON.parse(core.step(JSON.stringify({ event, ...facts })));
}

const moves = new WeakMap<AttachHolder, ReturnType<typeof createSessionSwitch>>();

/** The old Attach can close before the new one exists. Their holder survives both. */
export function sessionSwitch(holder: AttachHolder) {
  let move = moves.get(holder);
  if (!move) {
    move = createSessionSwitch(holder, systemClock);
    moves.set(holder, move);
  }
  return move;
}

export function createSessionSwitch(holder: AttachHolder, clock: Clock) {
  let picture: Picture = { since: null, phase: 'idle', token: null, lost: null, confirmed: false };
  let core: PaneSwitch | null = null;
  let claimed = false;
  let released = false;
  let destination: { attach: Attach; session: string } | null = null;
  let deadline: Timer | null = null;
  let expiry: Timer | null = null;
  let expiresAt = 0;
  let keys: TypedPart[] = [];
  let count = 0;
  const listeners = new Set<() => void>();

  function publish(change: Partial<Picture>) {
    picture = { ...picture, ...change };
    listeners.forEach((notify) => notify());
  }

  function take() {
    clock.cancel(expiry);
    expiry = null;
    count = 0;
    const batch = keys;
    keys = [];
    return batch;
  }

  function drop() {
    const total = (picture.lost?.count ?? 0) + count;
    take();
    if (total) publish({ lost: { count: total, at: clock.now() } });
  }

  function finish() {
    clock.cancel(deadline);
    deadline = null;
    destination = null;
    core = null;
    claimed = false;
    released = false;
    publish({ since: null, phase: 'idle', token: null, confirmed: false });
  }

  function cancel(token?: symbol) {
    if (!core || (token && token !== picture.token)) return;
    step(core, 'cancel');
    if (keys.length) drop();
    finish();
  }

  function pick(since = clock.now()) {
    cancel();
    const token = Symbol();
    core = createPaneSwitch();
    const { limitMs } = step(core, 'pick');
    deadline = clock.after(limitMs, () => {
      if (!core || token !== picture.token) return;
      if (step(core, 'deadline').actions.includes('reveal')) publish({ phase: 'loading' });
      if (released && destination) progress(destination.attach);
    });
    publish({ token, since, phase: 'dim' });
    return token;
  }

  function progress(attach: Attach | null, chat = false) {
    if (!core || !destination || attach !== destination.attach) return;
    const state = attach.state();
    if (holder.current() !== attach || state.sessionName !== destination.session ||
        state.typing.kind === 'stopped' || state.keyChanged) return cancel();
    if (state.typing.kind !== 'open') return;
    const active = state.topology.activePane?.id;
    if (!active) {
      if (state.trouble) cancel();
      return;
    }
    const visible = shownPanes(state.topology, chat);
    const drawn = state.painted.has(active);
    const decision = step(core, 'progress', {
      active, drawn, allVisibleDrawn: drawn && visible.every((id) => state.painted.has(id)),
    });
    released = decision.release === active;
    if (released && keys.length) {
      if (clock.now() >= expiresAt) drop();
      else {
        const view = attach.view(active);
        for (const key of take()) {
          if (key.kind === 'press') view.press(key.press);
          else view.type(key.bytes);
        }
      }
    }
    if (decision.actions.includes('drawn')) finish();
  }

  function input(key: TypedPart | { kind: 'mouse' }): boolean {
    if (!core) return false;
    const size = key.kind === 'bytes' ? Array.from(bytesToUtf8(key.bytes)).length : 1;
    const { actions, expiryMs } = step(core, 'input', { count: size, mouse: key.kind === 'mouse', expiryPending: expiry !== null });
    if (key.kind === 'mouse' || actions.includes('ignore')) return true;
    if (actions.includes('startExpiry')) {
      expiresAt = clock.now() + expiryMs;
      expiry = clock.after(expiryMs, drop);
    }
    keys.push(key);
    count += size;
    if (released && destination) progress(destination.attach);
    return true;
  }

  return {
    snapshot: () => picture,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    pick, progress, cancel, input,
    owns: (token: symbol) => token === picture.token,
    claim() {
      const token = !claimed && picture.token ? picture.token : pick();
      claimed = true;
      return token;
    },
    confirm(token: symbol, attach: Attach, session: string) {
      if (token !== picture.token) return;
      destination = { attach, session };
      publish({ confirmed: true });
    },
    dismiss: () => publish({ lost: null }),
  };
}
