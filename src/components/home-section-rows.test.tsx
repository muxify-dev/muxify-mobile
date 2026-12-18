import React from 'react';
import { act, create } from 'react-test-renderer';

import { answered, asking, refused, UNASKED, type Listing } from '@/domain/host-listing';
import type { LiveListing, Received } from '@/ssh/host-listing-feed';
import type { HostServerState } from '@/ssh/host-server';
import benchLineFixture from '@/topics/__fixtures__/environment-bench-line.json';
import { parseEnvironment } from '@/topics/environment';
import { liveReading, type Freshness, type HostTopics, type Shown } from '@/topics/host-topics';

import { sectionRows, useSectionRows, type SectionSource } from './home-section-rows';

jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('@expo/ui/swift-ui', () => (require('@/test-support/native-elements') as typeof import('@/test-support/native-elements')).mockNativeElements());
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, {
  get: (_, name) => name === 'shapes'
    ? new Proxy({}, { get: (__, shape) => () => ({ shape }) })
    : (value: unknown) => ({ name, value }),
}));
jest.mock('@/components/tappable-row', () => ({ TAPPABLE_ROW: {} }));
jest.mock('@/components/topic-marks', () => ({ MarkImage: () => null }));

const CURRENT: Freshness = { kind: 'current' };
const snapshot = parseEnvironment(benchLineFixture);
const renamed = (label: string): typeof snapshot => {
  const card = <C extends typeof snapshot.pinned[number]>(each: C): C => (each.kind === 'topic' ? { ...each, topic: { ...each.topic, label } } : each);
  return { ...snapshot, pinned: snapshot.pinned.map(card), unpinned: { ...snapshot.unpinned, above: snapshot.unpinned.above.map(card), below: snapshot.unpinned.below.map(card) } };
};
const received = (at: number, shown = snapshot): Received => ({ snapshot: shown, at });
const live = (server: HostServerState, got: Received | null): LiveListing => ({ server, received: got, doubt: null });
const LIVE: HostServerState = { kind: 'live', build: 'muxify 1', protocol: 1 };
const sessions = (...names: string[]) => names.map((name) => ({ name, windowCount: 1 }));

/** What a Host's section is given: `liveReading`'s Listing and Topics for the state of the Host, as the hook makes them. */
interface Reading { live: LiveListing | null; last: Shown | null; sessions: Listing; failure: string | null; problem: boolean }
const nothing: Reading = { live: null, last: null, sessions: UNASKED, failure: null, problem: false };
const base: SectionSource = {
  hostId: 'host', view: 'board', collapsed: false, ...liveReading({ ...nothing, host: 'Dev' }), problem: null, freshness: CURRENT, opened: new Set(), moving: null,
};
const kept = { received: received(1), doubt: null };

/** Every phase of the Listing and every source of it, one change at a time. */
const steps: [string, Partial<Reading> & Partial<Pick<SectionSource, 'view' | 'opened' | 'collapsed' | 'freshness'>>][] = [
  ['reading, nothing yet', {}],
  ['reading, with the saved list', { last: kept }],
  ['pushed', { live: live(LIVE, received(2)), last: { received: received(2), doubt: null } }],
  ['a push that is in doubt', { freshness: { kind: 'not-updated', at: 5, error: 'Timed out' } }],
  ['the doubt is over', { freshness: CURRENT }],
  ['pushed again, a rename', { live: live(LIVE, received(3, renamed('Other'))), last: { received: received(3, renamed('Other')), doubt: null } }],
  ['sessions view', { view: 'sessions' }],
  ['board view', { view: 'board' }],
  ['connection closed, the list kept', { live: live({ kind: 'closed' }, received(3, renamed('Other'))) }],
  ['failed', { live: null, failure: 'No route' }],
  ['failed, another message', { failure: 'Timed out' }],
  ['host problem', { failure: null, problem: true }],
  ['sessions only, reading', { problem: false, live: live({ kind: 'sessions-only', reason: 'too old' }, null), sessions: asking(UNASKED) }],
  ['sessions only, read', { sessions: answered(sessions('api', 'docs')) }],
  ['sessions only, read again', { sessions: answered(sessions('docs', 'api', 'new')) }],
  ['sessions only, asking again', { sessions: asking(answered(sessions('docs'))) }],
  ['sessions only, sessions view', { view: 'sessions', sessions: answered(sessions('x', 'y')) }],
  ['sessions only, refused', { sessions: refused('No tmux') }],
  ['sessions only, refused with another message', { sessions: refused('No tmux server') }],
  ['installing', { live: live({ kind: 'installing' }, null), sessions: answered(sessions('api')) }],
  ['opened rows', { view: 'board', opened: new Set(['bench']) }],
  ['collapsed', { collapsed: true }],
  ['open again', { collapsed: false }],
];

describe('useSectionRows', () => {
  it.each([false, true])('gives the rows that are built without the memo after every change of what the section reads, in an order that runs %s', (reversed) => {
    let reading: Reading = nothing;
    let source: SectionSource = base;
    let seen!: ReturnType<typeof sectionRows>;
    const Probe = ({ of }: { of: SectionSource }) => {
      seen = useSectionRows({ ...of, topics: { ...of.topics } as HostTopics, freshness: { ...of.freshness } });
      return null;
    };
    let view!: ReturnType<typeof create>;
    act(() => { view = create(<Probe of={source} />); });
    for (const [name, change] of reversed ? [...steps].reverse() : steps) {
      const { view: tab, opened, collapsed, freshness, ...read } = change;
      reading = { ...reading, ...read };
      source = { ...source, ...liveReading({ ...reading, host: 'Dev' }), ...(tab === undefined ? {} : { view: tab }), ...(opened === undefined ? {} : { opened }), ...(collapsed === undefined ? {} : { collapsed }), ...(freshness === undefined ? {} : { freshness }) };
      act(() => view.update(<Probe of={source} />));
      expect({ step: name, rows: seen.newest }).toEqual({ step: name, rows: sectionRows(source).newest });
    }
    act(() => view.unmount());
  });

  it('keeps the rows between renders while nothing they read changed', () => {
    const source: SectionSource = { ...base, ...liveReading({ ...nothing, live: live({ kind: 'installing' }, null), sessions: answered(sessions('api')), host: 'Dev' }) };
    const results: unknown[] = [];
    const Probe = () => {
      results.push(useSectionRows({ ...source, topics: { ...source.topics } as HostTopics, freshness: { ...CURRENT } }).newest);
      return null;
    };
    let view!: ReturnType<typeof create>;
    act(() => { view = create(<Probe />); });
    act(() => view.update(<Probe />));
    expect(results[1]).toBe(results[0]);
    act(() => view.unmount());
  });
});
