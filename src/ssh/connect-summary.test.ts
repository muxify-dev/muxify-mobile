import { connectSummary } from './connect-summary';

describe('connectSummary', () => {
  it('names each part of a connect that reached its first Listing, in order', () => {
    expect(
      connectSummary(4_230, [
        { name: 'tailscale', ms: 912 },
        { name: 'ssh', ms: 288 },
        { name: 'host-server start', ms: 3_104 },
        { name: 'topics', ms: 790 },
      ]),
    ).toBe('connect 4.2 s: tailscale 0.9, ssh 0.3, host-server start 3.1, topics 0.8');
  });

  it('says how a connect ended when it stopped before the first Listing', () => {
    expect(
      connectSummary(12_400, [{ name: 'ssh', ms: 300 }, { name: 'host-server start', ms: 12_100 }], 'Sessions only: no answer'),
    ).toBe('connect 12.4 s: ssh 0.3, host-server start 12.1; Sessions only: no answer');
  });

  it('gives only the time and the end when no part finished', () => {
    expect(connectSummary(20_050, [], 'the dial failed at connecting')).toBe(
      'connect 20.1 s; the dial failed at connecting',
    );
  });
});
