import { hostNamings, isLabelOnHost, onHostLabel } from './host-mark';

const host = (id: string) => ({ id, displayName: `Host ${id}` });

describe('hostNamings', () => {
  it('names no Host while one Host or none is shown', () => {
    expect(hostNamings([])).toBeNull();
    expect(hostNamings([host('a')])).toBeNull();
  });

  it('names every Host for VoiceOver and the menu, and draws the name on every Host but the first', () => {
    expect([...hostNamings([host('a'), host('b'), host('c')])!]).toEqual([
      ['a', { name: 'Host a', drawn: false }],
      ['b', { name: 'Host b', drawn: true }],
      ['c', { name: 'Host c', drawn: true }],
    ]);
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
