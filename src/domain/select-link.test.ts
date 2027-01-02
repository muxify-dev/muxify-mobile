import type { Host } from '@/storage/records';

import { findHostOfMachine, parseSelectLink } from './select-link';

const host = (id: string, displayName: string, address: string, more: Partial<Host> = {}): Host =>
  ({ id, displayName, address, port: 22, identityId: 'me', ...more });

describe('the Host of a machine', () => {
  const hosts = [
    host('a', 'Home Mac', 'desktop.tail1234.ts.net'),
    host('b', 'Laptop', '100.64.0.1'),
    host('c', 'Box', 'box.local', { disabled: true }),
    host('d', 'Cellar', 'cellar.local', { hidden: true }),
  ];
  const found = (machine: string, among = hosts) => findHostOfMachine({ hosts: among }, machine)?.id;

  it.each([
    ['the name of the Host', 'Laptop', 'b'],
    ['the name in another case', 'home mac', 'a'],
    ['the first label of the address', 'desktop', 'a'],
    ['the first label in another case', 'DESKTOP', 'a'],
    ['the whole address', 'desktop.tail1234.ts.net', 'a'],
    ['an IP address', '100.64.0.1', 'b'],
    ['a Host that is hidden on Home', 'cellar', 'd'],
  ])('is found by %s', (_, machine, id) => {
    expect(found(machine)).toBe(id);
  });

  it.each([
    ['a part of a name', 'desk'],
    ['the first number of an IP address', '100'],
    ['a Host that is turned off', 'box'],
    ['no machine', ''],
  ])('is not found by %s', (_, machine) => {
    expect(found(machine)).toBeUndefined();
  });

  it('is the one with the name before one with the address', () => {
    expect(found('desktop', [...hosts, host('e', 'Desktop', 'other.local')])).toBe('e');
  });
});

it('reads a link, with empty parts for what it leaves out and the first of a part given twice', () => {
  expect(parseSelectLink({ host: ' desktop ', session: 'work/my api' })).toEqual({ machine: 'desktop', session: 'work/my api', topic: '' });
  expect(parseSelectLink({ host: ['a', 'b'], topic: 'bay' })).toEqual({ machine: 'a', session: '', topic: 'bay' });
});
