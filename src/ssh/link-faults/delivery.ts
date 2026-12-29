import type { Clock, Timer } from '@/lib/clock';

import type { LinkFaultId } from './catalogue';
import type { Test } from './link-faults';

export type Find = (id: LinkFaultId) => Test | undefined;

/** A delay or hold belongs to one stream. Another request on the channel can still finish. */
export function delivery(clock: Clock) {
  interface Pending {
    due: number;
    test: Test;
    send: () => void;
    cancel?: () => void;
  }
  const queues = new Map<unknown, Pending[]>();
  let timer: Timer | null = null;
  let closed = false;

  function drain() {
    clock.cancel(timer);
    let next = Infinity;
    for (const [key, items] of queues) {
      while (items.length && items[0].due <= clock.now()) {
        items.shift()!.send();
      }
      if (!items.length) queues.delete(key);
      else next = Math.min(next, items[0].due);
    }
    if (Number.isFinite(next)) timer = clock.after(Math.max(0, next - clock.now()), drain);
  }

  return {
    send(key: unknown, test: Test | undefined, send: () => void, cancel?: () => void) {
      if (closed) return cancel?.();
      const items = queues.get(key) ?? [];
      if (!test && !items.length) return send();
      const owner = test ?? items[items.length - 1].test;
      const due = !test ? clock.now() : test.id.endsWith('.slow') ? clock.now() + test.settings.waitMs : Infinity;
      items.push({ test: owner, due, send, cancel });
      queues.set(key, items);
      if (items.length === 1 && Number.isFinite(due)) drain();
    },
    changed(find: Find) {
      for (const items of queues.values()) {
        for (const item of items) {
          const active = find(item.test.id);
          if (!active || active.started !== item.test.started) item.due = clock.now();
        }
      }
      drain();
    },
    close() {
      closed = true;
      clock.cancel(timer);
      for (const items of queues.values()) {
        for (const item of items.splice(0)) item.cancel?.();
      }
      queues.clear();
    },
  };
}

export type Delivery = ReturnType<typeof delivery>;
