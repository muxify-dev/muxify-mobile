import { systemClock, type Clock, type Timer } from '@/lib/clock';

import { defaults, type LinkFaultId, type TestSettings } from './catalogue';

export interface Test {
  id: LinkFaultId;
  settings: TestSettings;
  started: number;
  ends: number;
  consumed?: boolean;
  sandbox?: true;
}

export type LinkFaults = ReturnType<typeof createLinkFaults>;

export function createLinkFaults(clock: Clock) {
  let tests: readonly Test[] = [];
  let timer: Timer | null = null;
  const listeners = new Set<() => void>();
  let last = clock.now();

  function publish(next: readonly Test[]) {
    const now = clock.now();
    tests = now < last ? [] : next.filter(t => t.ends > now);
    last = now;
    clock.cancel(timer);
    let at = Infinity;
    for (const test of tests) {
      at = Math.min(at, test.ends);
      if (test.id === 'connection.flaps') at = Math.min(at, now + 5000 - (now - test.started) % 5000);
    }
    timer = tests.length ? clock.after(at - now, () => publish(tests)) : null;
    for (const listener of [...listeners]) listener();
  }

  function stop(id: LinkFaultId) {
    publish(tests.filter(t => t.id !== id));
  }

  return {
    tests: () => tests,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    replaceMenuTests(active: Test[]) {
      publish([...tests.filter(t => t.sandbox), ...active]);
    },
    refresh() { if (tests.length) publish(tests); },
    start(id: LinkFaultId, options: Partial<TestSettings> = {}, source: 'menu' | 'sandbox' = 'menu') {
      const settings = { ...defaults(id), ...options };
      const started = clock.now();
      const down = id === 'connection.drops' && settings.downMs !== 'until-end' ? settings.downMs : Infinity;
      const ends = started + Math.min(settings.endsAfterMs, down, 600000);
      publish([...tests.filter(t => t.id !== id), { id, settings, started, ends, ...(source === 'sandbox' ? { sandbox: true as const } : {}) }]);
    },
    stop,
    resetAll: () => publish([]),
    consume(test: Test) {
      if (test.settings.times !== 'next' || test.consumed || !tests.includes(test)) return;
      if (test.id !== 'chat.answer-lost') return stop(test.id);
      // The chat's own deadline must pass before its subscription can confirm the Say.
      publish(tests.map(t => t === test ? { ...t, consumed: true, ends: Math.min(t.ends, clock.now() + 25000) } : t));
    },
  };
}

const app = createLinkFaults(systemClock);
export const appLinkFaults = () => app;
