import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AppPalettes } from '@/constants/app-theme';
import type { HostScreenRow } from '@/domain/host-screen';

import { GroupTitle } from './home-list-parts';
import { HostScreenRowView } from './host-screen-row-view';

jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('@expo/ui/swift-ui', () => (require('@/test-support/native-elements') as typeof import('@/test-support/native-elements')).mockNativeElements());
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, {
  get: (_, name) => name === 'shapes'
    ? new Proxy({}, { get: (__, shape) => () => ({ shape }) })
    : (value: unknown) => ({ name, value }),
}));
jest.mock('@/components/tappable-row', () => ({ TAPPABLE_ROW: {} }));
jest.mock('@/components/topic-marks', () => ({ MarkImage: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noActions = { onOpenSession: () => {}, onOpenTopic: () => {}, onToggle: () => {} };

function render(element: React.ReactElement): ReactTestRenderer {
  let view!: ReactTestRenderer;
  act(() => { view = create(element); });
  return view;
}

const valueOf = (row: HostScreenRow) => {
  const view = render(<HostScreenRowView row={row} palette={AppPalettes.dark} actions={noActions} />);
  const button = view.root.findAllByType('Button' as never)[0]!;
  return (button.props.modifiers as { name: string; value: unknown }[]).find((each) => each.name === 'accessibilityValue')?.value;
};

it('gives a group title the header trait, so VoiceOver reads it as a heading', () => {
  const view = render(<GroupTitle titleId="pinned" palette={AppPalettes.dark}>Pinned</GroupTitle>);
  const title = view.root.findByType('Text' as never);
  expect(title.props.modifiers).toContainEqual({ name: 'accessibilityAddTraits', value: ['isHeader'] });
});

it.each([
  { kind: 'bench', opened: false, spoken: 'Collapsed' },
  { kind: 'bench', opened: true, spoken: 'Expanded' },
  { kind: 'no-topic', opened: false, spoken: 'Collapsed' },
  { kind: 'no-topic', opened: true, spoken: 'Expanded' },
] as const)('says the $kind row is $spoken when opened is $opened', ({ kind, opened, spoken }) => {
  const row: HostScreenRow = kind === 'bench' ? { kind, opened } : { kind, opened, count: 2 };
  expect(valueOf(row)).toBe(spoken);
});
