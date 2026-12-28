import type { Host } from '@/storage/records';

import { hostNamings, nameOfHost, isLabelOnHost, onHostLabel } from './host-mark';

const host = (id: string) => ({ id, displayName: `Host ${id}` });

describe('hostNamings', () => {
  it('names no Host while one Host or none is shown', () => {
    expect(hostNamings([])).toBeNull();
    expect(hostNamings([host('a')])).toBeNull();
  });

  it('names every Host, the first too', () => {
    expect([...hostNamings([host('a'), host('b'), host('c')])!]).toEqual([
      ['a', { name: 'Host a' }],
      ['b', { name: 'Host b' }],
      ['c', { name: 'Host c' }],
    ]);
  });
});

describe('nameOfHost', () => {
  const saved = (id: string, more: Partial<Host> = {}) => ({ ...host(id), ...more }) as Host;

  it('names no Host while it is the only one that Home shows', () => {
    expect(nameOfHost({ hosts: [saved('a')] }, 'a')).toBeUndefined();
    expect(nameOfHost({ hosts: [saved('a'), saved('b', { hidden: true }), saved('c', { disabled: true })] }, 'a')).toBeUndefined();
  });

  it('names each Host while Home shows another one', () => {
    const hosts = [saved('a'), saved('b'), saved('c', { hidden: true })];
    expect(['a', 'b', 'c'].map((id) => nameOfHost({ hosts }, id))).toEqual(['Host a', 'Host b', 'Host c']);
  });
});

describe('the Host suffix of a label', () => {
  it('ends a label with ", on {Host}", and leaves it alone with no Host', () => {
    expect(onHostLabel('Topic Ship', 'Mac')).toBe('Topic Ship, on Mac');
    expect(onHostLabel('Topic Ship', undefined)).toBe('Topic Ship');
  });

  it('finds the label with or without the suffix, and nothing longer', () => {
    expect(isLabelOnHost('Topic Ship', 'Topic Ship')).toBe(true);
    expect(isLabelOnHost('Topic Ship, on Mac', 'Topic Ship')).toBe(true);
    expect(isLabelOnHost('Topic Shipping', 'Topic Ship')).toBe(false);
  });
});
