import { createTestClock } from '@/lib/test-clock';
import { createLinkFaults } from '@/ssh/link-faults/link-faults';

import { sandboxCommands } from './sandbox-link-faults';

jest.mock('@/diagnostics/device-log', () => ({}));
jest.mock('expo-file-system', () => ({}));

it('ignores a partial write and a second notification for the same command', () => {
  const clock = createTestClock();
  const faults = createLinkFaults(clock);
  const log = jest.fn();
  const read = sandboxCommands(faults, log);
  const command = { action: 'on', id: 'connection.drops', settings: { downMs: 'until-end' }, token: 'a' };
  read('{');
  read(JSON.stringify({ ...command, id: 'unknown' }));
  expect(faults.tests()).toHaveLength(0);
  read(JSON.stringify(command));
  clock.advance(11000);
  read(JSON.stringify(command));
  expect(faults.tests()[0].started).toBe(0);
  expect(log.mock.calls).toEqual([['link fault: connection.drops on (set by the e2e sandbox) a']]);
  read(JSON.stringify({ ...command, action: 'off', token: 'b' }));
  expect(faults.tests()).toHaveLength(0);
  expect(log).toHaveBeenLastCalledWith('link fault: connection.drops off (set by the e2e sandbox) b');
});
