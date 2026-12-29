import { answered, HOST_PROBLEM, refused, UNASKED, type Listing } from './host-listing';
import { hostHeaderState, type HostHeaderInput } from './host-header';
import { snapshotPush } from '@/test-support/fake-host-server';
import { parseEnvironment } from '@/topics/environment';
import type { Freshness, Shown } from '@/topics/host-topics';

const NOW = 10_000_000;
const MINUTE = 60_000;
const shown = (at = NOW, doubt: Shown['doubt'] = null): Shown => ({ received: { snapshot: parseEnvironment(snapshotPush()), at }, doubt });
const CURRENT: Freshness = { kind: 'current' };

const base: HostHeaderInput = { listing: answered([]), topics: { kind: 'listed', ...shown() }, freshness: CURRENT, problem: null, held: true, now: NOW, trying: null, address: '10.0.0.1', lastTry: null };
const said = (over: Partial<HostHeaderInput>) => hostHeaderState({ ...base, ...over });

const cases: [string, Partial<HostHeaderInput>, { text: string; tryAgain: boolean; busy?: true }][] = [
  ['a current Listing says nothing', {}, { text: '', tryAgain: false }],
  ['a quiet wait says nothing', { freshness: { kind: 'quiet', until: NOW + 1 } }, { text: '', tryAgain: false }],
  ['the first read with nothing saved is Reading…', { listing: UNASKED, topics: { kind: 'loading', last: null } }, { text: 'Reading…', tryAgain: false }],
  ['a saved Listing shows no Reading…', { listing: { phase: 'reading', sessions: [] }, topics: { kind: 'loading', last: shown() } }, { text: '', tryAgain: false }],
  ['an update on its way is Updating…', { freshness: { kind: 'updating' } }, { text: 'Updating…', tryAgain: false, busy: true }],
  [
    'a failed update says how old the Listing is, with Try again',
    { topics: { kind: 'failed', error: 'no route', last: shown() }, listing: refused('no route'), freshness: { kind: 'not-updated', at: NOW - 5 * MINUTE, error: 'no route' } },
    { text: 'Not updated · 5 min ago', tryAgain: true },
  ],
  ['a refusal with no Listing says why, with Try again', { topics: { kind: 'failed', error: 'tmux is not installed', last: null }, listing: refused('tmux is not installed') }, { text: 'tmux is not installed', tryAgain: true }],
  [
    'a Host Problem says its title, with Try again, over a kept Listing',
    { topics: { kind: 'host-problem', last: shown() }, listing: HOST_PROBLEM, problem: { title: 'Could not reach Dev Host' } },
    { text: 'Could not reach Dev Host', tryAgain: true },
  ],
  ['a Host Problem with nothing kept says its title too', { topics: { kind: 'host-problem', last: null }, listing: HOST_PROBLEM, problem: { title: 'Could not reach Dev Host' } }, { text: 'Could not reach Dev Host', tryAgain: true }],
  ['the Host CLI install is Installing Muxify…', { topics: { kind: 'installing', last: null } }, { text: 'Installing Muxify…', tryAgain: false, busy: true }],
  ['a Host CLI update is Installing Muxify…', { topics: { kind: 'updating', last: null } }, { text: 'Installing Muxify…', tryAgain: false, busy: true }],
  [
    'a Host with no Host Server says Topics unavailable',
    { topics: { kind: 'unavailable', last: null, host: 'Dev Host', reason: 'no muxify' }, listing: answered([]) },
    { text: 'Topics unavailable', tryAgain: false },
  ],
];

it.each(cases)('%s', (_, over, expected) => {
  expect(said(over)).toEqual(expected);
});

describe('a try that the user started', () => {
  const problem = { title: 'Could not reach Dev Host' };
  const failed: Partial<HostHeaderInput> = { topics: { kind: 'host-problem', last: shown() }, listing: HOST_PROBLEM, problem };

  it.each([
    ['connecting', 'Connecting to 10.0.0.1…'],
    ['checking-host-key', 'Checking the Host key…'],
    ['signing-in', 'Signing in…'],
    ['attaching', 'Reading Topics…'],
    ['reading', 'Reading Topics…'],
  ] as const)('says %s as "%s", busy and with no Try again', (step, text) => {
    expect(said({ ...failed, trying: step })).toEqual({ text, tryAgain: false, busy: true });
  });

  it('says how long ago a failed try ended, after the Host Problem', () => {
    expect(said({ ...failed, lastTry: NOW - 1000 })).toEqual({ text: 'Could not reach Dev Host · just now', tryAgain: true });
    expect(said({ ...failed, lastTry: NOW - 2 * MINUTE })).toEqual({ text: 'Could not reach Dev Host · 2 min ago', tryAgain: true });
  });

  it('says it after a refusal with no Listing too', () => {
    expect(said({ topics: { kind: 'failed', error: 'tmux is not installed', last: null }, listing: refused('tmux is not installed'), lastTry: NOW })).toEqual({ text: 'tmux is not installed · just now', tryAgain: true });
  });

  it('says nothing of a try on a collapsed section', () => {
    expect(said({ held: false, trying: 'signing-in', lastTry: NOW })).toEqual({ text: '', tryAgain: false });
  });
});

describe('a collapsed section, which holds no Connection', () => {
  const stale: Partial<HostHeaderInput> = { held: false, topics: { kind: 'loading', last: shown(NOW - 3 * 60 * MINUTE) }, listing: { phase: 'reading', sessions: [] } };

  it('says how old the saved Listing is, with no Try again', () => {
    expect(said(stale)).toEqual({ text: 'Not updated · 3 hr ago', tryAgain: false });
  });

  it('ignores a Host Problem and an update that it does not hold', () => {
    expect(said({ ...stale, problem: { title: 'Could not reach Dev Host' }, freshness: { kind: 'updating' } })).toEqual({ text: 'Not updated · 3 hr ago', tryAgain: false });
  });

  it('says nothing for a Host with no saved Listing, and for a Listing that another Connection keeps current', () => {
    const none: Listing = UNASKED;
    expect(said({ held: false, topics: { kind: 'loading', last: null }, listing: none })).toEqual({ text: '', tryAgain: false });
    expect(said({ held: false })).toEqual({ text: '', tryAgain: false });
  });
});
