import { act, render, screen } from '@testing-library/react-native';

import type { Appearance } from '@/constants/app-theme';
import type { Cover } from '@/domain/cover';

import { ConnectionScreen } from './connection-screen';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const palette = { background: '#000', destructive: '#f00', controlAccent: '#0af' } as Appearance;

type Shown = Extract<Cover, { kind: 'connection-screen' }>;

const WAITING: Shown = { kind: 'connection-screen', title: 'Connecting', steps: null, failure: null, actions: ['go-home'] };
const FAILED: Shown = {
  ...WAITING,
  title: 'Could not reach Dev Host',
  failure: { stop: 'host-unreachable', title: 'Could not reach Dev Host', reason: 'Timed out', actions: ['try-again', 'go-home'] },
};

const drawn = (cover: Shown) => <ConnectionScreen cover={cover} place={null} palette={palette} appearance="dark" onAction={() => {}} />;
const says = (text: string) => screen.UNSAFE_root.findAll((node) => typeof node.type === 'string' && node.props.text === text).length > 0;
const pass = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

const LONG = 'This is taking longer than usual.';
const TOO_LONG = 'This is taking too long. Something may be wrong.';

describe('a connect on the Connection Screen that does not end', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('says that it takes too long, in stronger words, until the failure takes its place', () => {
    const { rerender } = render(drawn(WAITING));
    pass(7_900);
    expect(says(LONG)).toBe(false);
    pass(200);
    expect(says(LONG)).toBe(true);
    pass(10_000);
    expect(says(TOO_LONG)).toBe(true);
    expect(says(LONG)).toBe(false);

    rerender(drawn(FAILED));
    expect(says('Timed out')).toBe(true);
    expect(says(TOO_LONG)).toBe(false);

    // Try again starts a new wait, with a time of its own.
    rerender(drawn(WAITING));
    pass(7_900);
    expect(says(LONG)).toBe(false);
    pass(200);
    expect(says(LONG)).toBe(true);
  });
});
