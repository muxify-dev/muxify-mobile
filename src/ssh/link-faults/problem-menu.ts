import type { Clock } from '@/lib/clock';

import { defaults, isLinkFault, type LinkFaultId, type TestSettings } from './catalogue';
import type { LinkFaults, Test } from './link-faults';

interface FileStore {
  read(): string | null;
  write(text: string | null): void;
}

type Choices = Partial<Record<LinkFaultId, TestSettings>>;

function valid(s: TestSettings) {
  return typeof s?.host === 'string' && s.host.length > 0 && ['next', 'every'].includes(s.times)
    && [1000, 3000, 6000].includes(s.waitMs) && [30000, 120000, 600000].includes(s.endsAfterMs)
    && [10000, 30000, 'until-end'].includes(s.downMs);
}

function decode(text: string, now: number): { choices: Choices; active: Test[] } {
  const { saved, choices, active } = JSON.parse(text);
  if (!Number.isSafeInteger(saved) || saved > now || !Array.isArray(active) || !choices || Array.isArray(choices)
      || typeof choices !== 'object') throw new Error('Invalid Link Faults file');
  for (const id of Object.keys(choices)) {
    if (!isLinkFault(id) || !valid(choices[id])) throw new Error('Invalid settings');
  }
  const seen = new Set<LinkFaultId>();
  for (const test of active) {
    const { id, started, ends, settings } = test;
    if (!isLinkFault(id) || seen.has(id) || !Number.isSafeInteger(started) || started > saved
        || !Number.isSafeInteger(ends) || ends <= started || !valid(settings)
        || ends - started > settings.endsAfterMs || test.sandbox
        || (id === 'connection.drops' && settings.downMs !== 'until-end' && ends - started > settings.downMs)
        || (test.consumed !== undefined && (test.consumed !== true || id !== 'chat.answer-lost'))) {
      throw new Error('Invalid Test');
    }
    seen.add(id);
  }
  return { choices, active: active.filter(t => t.ends > now) };
}

/** A sandbox command uses the same link, but never appears in the menu or the saved Tests. */
export function problemMenu(faults: LinkFaults, clock: Clock) {
  let choices: Choices = {};
  let state = { active: [] as Test[], canReset: false };
  let file: FileStore | undefined;
  let log: (message: string) => void = () => {};
  const listeners = new Set<() => void>();
  const settings = (id: LinkFaultId) => choices[id] ?? defaults(id);

  function publish() {
    const active = faults.tests().filter(t => !t.sandbox);
    const canReset = active.length > 0 || Object.keys(choices).length > 0;
    for (const test of state.active) {
      if (!active.some(t => t.id === test.id)) log(`link fault: ${test.id} off`);
    }
    for (const test of active) {
      if (!state.active.some(t => t.id === test.id)) log(`link fault: ${test.id} on`);
    }
    state = { active, canReset };
    try {
      file?.write(canReset ? JSON.stringify({ saved: clock.now(), choices, active }) : null);
    } catch {
      log('Could not save Link Faults');
    }
    for (const listener of listeners) listener();
  }
  faults.subscribe(publish);
  const stopAll = () => faults.replaceMenuTests([]);
  return {
    load(store: FileStore, record: (message: string) => void) {
      file = store;
      log = record;
      try {
        const text = store.read();
        if (text === null) return;
        const saved = decode(text, clock.now());
        choices = saved.choices;
        faults.replaceMenuTests(saved.active);
      } catch {
        choices = {};
        stopAll();
        log('Could not restore Link Faults');
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => state,
    settings,
    change(id: LinkFaultId, update: Partial<TestSettings>) {
      const next = { ...settings(id), ...update };
      if (JSON.stringify(next) === JSON.stringify(defaults(id))) delete choices[id];
      else choices[id] = next;
      publish();
    },
    start: (id: LinkFaultId) => faults.start(id, settings(id)),
    stop: (id: LinkFaultId) => faults.stop(id),
    stopAll,
    reset() {
      choices = {};
      stopAll();
    },
  };
}
