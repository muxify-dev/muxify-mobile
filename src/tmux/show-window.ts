import { systemClock, type Clock } from '@/lib/clock';

import type { Attach } from './attach';

export async function pickWindow(attach: Pick<Attach, 'selectWindow'>, id: string, afterWait?: () => void) {
  const answer = afterWait ? await attach.selectWindow(id, afterWait) : await attach.selectWindow(id);
  if (answer === 'host-key') throw new Error('The Host key changed.');
  if (answer === 'switching') throw new Error('A Session switch is already in progress.');
  if (answer === 'stopped') throw new Error('The Session is not connected.');
  return answer;
}

/** The part of an Attach that shows a Window. */
export type WindowShower = Pick<Attach, 'state' | 'subscribe' | 'refreshTopology' | 'selectWindow'>;

/**
 * Shows the Window with tmux's id, as a pick of its row in the Edge Drawer
 * does once the Session is held. A Window the Host just made may not be in the
 * Topology yet, so this re-reads it and waits up to `waitMs`. Answers whether
 * the Window is shown; false leaves the Session as it is.
 */
export async function showWindow(attach: WindowShower, id: string, waitMs = 3000, clock: Clock = systemClock): Promise<boolean> {
  const find = () => attach.state().topology.windows.find((window) => window.id === id);
  if (!find()) {
    attach.refreshTopology();
    await new Promise<void>((resolve) => {
      let stop: (() => void) | undefined;
      const done = () => { clock.cancel(timer); stop?.(); resolve(); };
      const timer = clock.after(waitMs, done);
      stop = attach.subscribe(() => { if (find()) done(); });
      if (find()) done();
    });
  }
  const window = find();
  if (!window) return false;
  if (window.active) return true;
  return await pickWindow(attach, window.id) === 'now';
}
