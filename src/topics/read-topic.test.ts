import { createTestClock } from '@/lib/test-clock';

import type { TopicId } from './environment';
import { readTopic } from './read-topic';

const mockClock = createTestClock(1_000);
const mockLog: string[] = [];
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: (_tag: string, text: string) => mockLog.push(text) }) }));
jest.mock('@/storage/device-store', () => ({
  deviceHostStore: () => ({ load: async () => ({ hosts: [{ id: 'host', displayName: 'Dev Host' }] }) }),
}));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({}) }));
jest.mock('./host-writes', () => ({
  pushedTopic: async () => {
    mockClock.advance(2_500);
    return { kind: 'answered', answer: { id: 'topic' } };
  },
}));

it('logs how long the whole read of a Topic took, the connect included', async () => {
  const read = await readTopic('host', 'topic' as TopicId, mockClock);

  expect(read.kind).toBe('shown');
  expect(mockLog).toEqual(['Dev Host showed a Topic in 2.5 s']);
});
