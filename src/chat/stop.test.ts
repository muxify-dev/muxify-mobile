import type { Entry } from './conversation';
import { emptyConversation, type ConversationState } from './conversation-store';
import {
  ESC_GAP_MS, STOP_IDLE, escPresses, sendStop, stopButton, stopFed, stopOffered, stopTapped, type StopState,
} from './stop';

const conversation = (over: Partial<ConversationState> = {}): ConversationState =>
  ({ ...emptyConversation, id: 'c1', agent: 'claude', status: 'working', count: 4, ...over });
const entry = (index: number, over: Partial<Entry> = {}) => ({ index, role: 'assistant', meta: null, ...over }) as Entry;

describe('stopOffered', () => {
  it('is on offer while the Agent works with nothing else in the way', () => {
    expect(stopOffered(conversation())).toBe(true);
  });

  it('is on offer during an Auto-review: no dialog is open that Esc would answer', () => {
    expect(stopOffered(conversation({ agent: 'codex', autoReview: true }))).toBe(true);
  });

  it('is not on offer unless the Status is working', () => {
    for (const status of ['done', 'failed', 'blocked', null] as const) expect(stopOffered(conversation({ status }))).toBe(false);
  });

  it('is not on offer while an Approval card is open: Esc would answer its dialog', () => {
    expect(stopOffered(conversation({ approvals: [{ id: 'a1' } as never] }))).toBe(false);
  });

  it('is not on offer while the Chat Adapter cannot run', () => {
    expect(stopOffered(conversation({ adapterFailure: { reason: 'boom', restarts: true } }))).toBe(false);
  });

  it('is not on offer while the Pane shows something else: Esc would go there', () => {
    expect(stopOffered(conversation({ sendOff: 'Claude Code shows its agent list' }))).toBe(false);
  });

  it('is not on offer for an Agent that has its own say verb', () => {
    expect(stopOffered(conversation({ verbs: ['say'] }))).toBe(false);
  });
});

describe('a Stop request', () => {
  it('shows Stop when it is on offer, and nothing when it is not', () => {
    expect(stopButton(STOP_IDLE, true)).toBe('stop');
    expect(stopButton(STOP_IDLE, false)).toBeNull();
  });

  it('shows Stopping… from the tap, also if the offer has gone', () => {
    const sent = stopTapped(conversation());
    expect(stopButton(sent, true)).toBe('stopping');
    expect(stopButton(sent, false)).toBe('stopping');
  });

  it('ends when the Status leaves working, as Codex, Pi and OpenCode do', () => {
    const sent = stopTapped(conversation());
    expect(stopFed(sent, conversation())).toBe(sent);
    expect(stopFed(sent, conversation({ status: 'done' }))).toBe(STOP_IDLE);
  });

  it('ends on an interrupt Entry from the tap on, and Stop stays away while the Status stays working (Claude Code)', () => {
    const sent = stopTapped(conversation({ count: 4 }));
    const stopped = stopFed(sent, conversation({ count: 5, entries: [entry(4, { role: 'user', meta: 'interrupt' })] }));
    expect(stopped).toEqual({ kind: 'stopped', at: 4 });
    expect(stopButton(stopped, true)).toBeNull();
    expect(stopFed(stopped, conversation({ count: 5, entries: [entry(4, { role: 'user', meta: 'interrupt' })] }))).toBe(stopped);
  });

  it('ignores an interrupt Entry from before the tap', () => {
    const sent = stopTapped(conversation({ count: 4 }));
    expect(stopFed(sent, conversation({ entries: [entry(2, { role: 'user', meta: 'interrupt' })] }))).toBe(sent);
  });

  it('offers Stop again when a new user Entry follows the interrupt, or the Status changes', () => {
    const stopped: StopState = { kind: 'stopped', at: 4 };
    const interrupt = entry(4, { role: 'user', meta: 'interrupt' });
    expect(stopFed(stopped, conversation({ entries: [interrupt, entry(5, { role: 'assistant' })] }))).toBe(stopped);
    expect(stopFed(stopped, conversation({ entries: [interrupt, entry(5, { role: 'user', meta: 'compact_summary' })] }))).toBe(stopped);
    expect(stopFed(stopped, conversation({ entries: [interrupt, entry(5, { role: 'user' })] }))).toBe(STOP_IDLE);
    expect(stopFed(stopped, conversation({ status: 'done' }))).toBe(STOP_IDLE);
  });

  it('changes nothing while idle', () => {
    expect(stopFed(STOP_IDLE, conversation({ status: 'done' }))).toBe(STOP_IDLE);
  });
});

describe('sendStop', () => {
  const run = async (agent: string | null) => {
    const log: string[] = [];
    await sendStop(agent, (key) => log.push(key), async (ms) => { log.push(`wait ${ms}`); });
    return log;
  };

  it('presses Esc one time for each built-in Agent but OpenCode', async () => {
    for (const agent of ['claude', 'codex', 'pi', 'membr', null]) expect(await run(agent)).toEqual(['Escape']);
  });

  it('presses Esc two times for OpenCode, a short wait between: the first arms, the second interrupts', async () => {
    expect(escPresses('opencode')).toBe(2);
    expect(await run('opencode')).toEqual(['Escape', `wait ${ESC_GAP_MS}`, 'Escape']);
  });
});
