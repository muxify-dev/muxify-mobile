import React from 'react';
import { act, create } from 'react-test-renderer';

import { CHROME } from '@/constants/app-theme';
import type { HostNaming } from '@/domain/host-mark';
import type { HostScreenRow } from '@/domain/host-screen';
import type { TopicId } from '@/topics/environment';
import type { TopicDetail } from '@/topics/topic-detail';

import { HostScreenRowView } from './host-screen-row-view';

jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a jest.mock factory runs before any import.
jest.mock('@expo/ui/swift-ui', () => (require('@/test-support/native-elements') as typeof import('@/test-support/native-elements')).mockNativeElements());
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, {
  get: (_, name) => name === 'shapes'
    ? new Proxy({}, { get: (__, shape) => () => ({ shape }) })
    : (value: unknown) => ({ name, value }),
}));
jest.mock('@/components/tappable-row', () => ({ TAPPABLE_ROW: {}, DENSE_ROW_TEXT: {} }));
jest.mock('@/components/topic-marks', () => ({ MarkImage: () => null }));

const seed: TopicDetail = { id: 't1' as TopicId, label: 'Ship', note: null, state: 'live', sessions: [], agentPanes: [] };
const topic: HostScreenRow = { kind: 'topic', id: 't1' as TopicId, label: 'Ship', note: null, mark: null, pinned: false, section: 'unbenched', dimmed: false, seed };
const noActions = { onOpenSession: () => {}, onOpenTopic: () => {}, onToggle: () => {} };

function render(host: HostNaming | undefined) {
  let view!: ReturnType<typeof create>;
  act(() => { view = create(<HostScreenRowView row={topic} palette={CHROME} actions={noActions} host={host} />); });
  return view;
}

function labelsOf(host: HostNaming | undefined): unknown[] {
  const view = render(host);
  const labels = view.root
    .findAll((node) => Array.isArray(node.props.modifiers))
    .flatMap((node) => (node.props.modifiers as { name: string; value: unknown }[]).filter((modifier) => modifier.name === 'accessibilityLabel').map((modifier) => modifier.value));
  act(() => view.unmount());
  return [...new Set(labels)];
}

function textsOf(host: HostNaming | undefined): unknown[] {
  const view = render(host);
  const texts = view.root.findAll((node) => String(node.type) === 'Text').map((node) => node.props.children);
  act(() => view.unmount());
  return texts;
}

describe('a card names its Host when more than one Host is on', () => {
  it('ends its accessibility label with ", on {Host name}", whether or not it draws the name', () => {
    expect(labelsOf({ name: 'Studio Mac', drawn: true })).toContain('Topic Ship, on Studio Mac');
    expect(labelsOf({ name: 'Studio Mac', drawn: false })).toContain('Topic Ship, on Studio Mac');
  });

  it('keeps the plain label when one Host is on', () => {
    expect(labelsOf(undefined)).toEqual(['Topic Ship']);
  });

  it('draws the name at the end of the line when the Host is not the first, and nothing otherwise', () => {
    expect(textsOf({ name: 'Studio Mac', drawn: true })).toEqual(['Ship', 'Studio Mac']);
    expect(textsOf({ name: 'Studio Mac', drawn: false })).toEqual(['Ship']);
    expect(textsOf(undefined)).toEqual(['Ship']);
  });
});
