import { hostStrip, type StripHost } from './host-strip';

const host = (name: string, text: string, tryAgain = true, busy = false): StripHost => ({
  hostId: name.toLowerCase(),
  name,
  state: { text, tryAgain, ...(busy ? { busy: true as const } : {}) },
});

describe('the strip line', () => {
  it('is none while every Host is live, also while one reads or updates', () => {
    expect(hostStrip([host('Studio Mac', '', false), host('Dev Host', 'Updating…', false)])).toBeNull();
  });

  it('names the one Host that is not live, with its own words and its Try again', () => {
    const strip = hostStrip([host('Studio Mac', 'Not updated · 3 min'), host('Dev Host', '', false)]);

    expect(strip).toMatchObject({ kind: 'one', text: 'Studio Mac · Not updated · 3 min', host: { hostId: 'studio mac' } });
  });

  it('keeps the words of a Host Problem', () => {
    expect(hostStrip([host('Dev Host', 'Host key changed · 1 min')])).toMatchObject({ text: 'Dev Host · Host key changed · 1 min' });
  });

  it('does not say the name twice when the words of a Host Problem name the Host', () => {
    expect(hostStrip([host('Dev Host', 'Could not reach Dev Host · 2 min')])).toMatchObject({ text: 'Could not reach Dev Host · 2 min' });
  });

  it('counts a try in progress as not live, and shows its step', () => {
    expect(hostStrip([host('Dev Host', 'Connecting to 10.0.0.2…', false, true)])).toMatchObject({ kind: 'one', text: 'Dev Host · Connecting to 10.0.0.2…' });
  });

  it('names two or more Hosts on one line, in the order given, and lists each for Details', () => {
    const strip = hostStrip([host('Studio Mac', 'Not updated · 3 min'), host('Live', '', false), host('Dev Host', 'Host key changed')]);

    expect(strip).toMatchObject({ kind: 'many', text: 'Studio Mac, Dev Host · Not updated' });
    expect(strip?.kind === 'many' && strip.hosts.map((each) => each.name)).toEqual(['Studio Mac', 'Dev Host']);
  });
});
