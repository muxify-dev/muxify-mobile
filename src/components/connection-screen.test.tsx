import { act, fireEvent, render, screen } from '@testing-library/react-native';

import type { Appearance } from '@/constants/app-theme';
import type { Cover } from '@/domain/cover';

import { ConnectionScreen } from './connection-screen';

jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const palette = { background: '#000', destructive: '#f00', controlAccent: '#0af' } as Appearance;

type Shown = Extract<Cover, { kind: 'connection-screen' }>;

const WAITING: Shown = { kind: 'connection-screen', title: 'Connecting', failure: null, actions: ['go-home'] };
const FAILED: Shown = {
  ...WAITING,
  title: 'Could not reach Dev Host',
  failure: { stop: 'host-unreachable', title: 'Could not reach Dev Host', reason: 'Timed out', actions: ['try-again', 'go-home'] },
};

const drawn = (cover: Shown) => <ConnectionScreen cover={cover} place={null} palette={palette} appearance="dark" onAction={() => {}} />;
const says = (text: string) => screen.queryByText(text) !== null;
const pass = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

const LONG = 'This is taking longer than usual.';
const TOO_LONG = 'The Host does not answer. Trying again.';

describe('a connect on the Connection Screen that does not end', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('says that it takes too long, in stronger words, until the failure takes its place', async () => {
    const { rerender } = await render(drawn(WAITING));
    await pass(7_900);
    expect(says(LONG)).toBe(false);
    await pass(200);
    expect(says(LONG)).toBe(true);
    await pass(10_000);
    expect(says(TOO_LONG)).toBe(true);
    expect(says(LONG)).toBe(false);

    await rerender(drawn(FAILED));
    expect(says('Could not reach Dev Host')).toBe(true);
    expect(says(TOO_LONG)).toBe(false);

    // Try again starts a new wait, with a time of its own.
    await rerender(drawn(WAITING));
    await pass(7_900);
    expect(says(LONG)).toBe(false);
    await pass(200);
    expect(says(LONG)).toBe(true);
  });
});

describe('the Outage of the open Host', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('keeps counting from the tap when the switch hands off to Connecting', async () => {
    const tappedAt = Date.now();
    const draw = (switching: boolean) => (
      <ConnectionScreen hostId="dev" tappedAt={switching ? tappedAt : undefined} switching={switching}
        cover={switching ? null : WAITING} place={{ hostName: 'Dev Host', session: 'api' }}
        palette={palette} appearance="dark" onAction={() => {}} />
    );
    await pass(4_000);
    const { rerender } = await render(draw(true));
    await pass(3_999);
    expect(screen.queryByText(LONG)).toBeNull();
    await pass(1);
    expect(screen.getByText(LONG)).toBeTruthy();
    await pass(9_999);
    await rerender(draw(false));
    expect(says(LONG)).toBe(true);
    await pass(1);
    expect(says('Dev Host does not answer. Trying again.')).toBe(true);
    await pass(42_000);
    expect(says('Still no answer. Check that Dev Host is on and that this phone is online.')).toBe(true);
  });

  it('shows one retry in place through a switch and stops when the Host answers', async () => {
    const onAction = jest.fn();
    const draw = (switching: boolean, cover: Shown | null) => (
      <ConnectionScreen hostId="dev" switching={switching} cover={cover} place={null}
        palette={palette} appearance="dark" onAction={onAction} />
    );
    const { rerender } = await render(draw(true, null));
    await pass(60_000);
    const button = screen.getByText('Try now');
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(onAction.mock.calls).toEqual([['try-again']]);
    await rerender(draw(false, WAITING));
    await pass(7_999);
    expect(says('Trying now…')).toBe(true);
    await pass(1);
    expect(says('Still trying…')).toBe(true);
    await rerender(draw(false, FAILED));
    expect(says('Still trying…')).toBe(false);
    await fireEvent.press(screen.getByText('Try again'));
    await pass(999);
    expect(says('Trying now…')).toBe(true);
    await pass(1);
    expect(says('Try again')).toBe(true);
  });

  it('uses the original loss on a late mount and after Try now', async () => {
    const since = Date.now() - 18_000;
    const connect = (tries: number) => (
      <ConnectionScreen hostId="dev" link={{ kind: 'down', since, tries, retryAt: since + 80_000 }}
        cover={WAITING} place={{ hostName: 'Dev Host', session: 'api' }} palette={palette} appearance="dark" onAction={() => {}} />
    );
    const { rerender } = await render(connect(5));
    expect(says('Dev Host does not answer. Trying again.')).toBe(true);
    await pass(41_999);
    await rerender(connect(0));
    expect(says('Dev Host does not answer. Trying again.')).toBe(true);
    await pass(1);
    expect(says('Still no answer. Check that Dev Host is on and that this phone is online.')).toBe(true);
  });

  it('gives the refused sign-in in plain words with no technical detail', async () => {
    const cover: Shown = { ...WAITING, failure: { stop: 'authentication', title: 'Failure', reason: 'AUTH_FAILED', actions: ['edit-host'] } };
    await render(<ConnectionScreen hostId="dev" cover={cover} place={{ hostName: 'Dev Host', session: 'api' }}
      palette={palette} appearance="dark" onAction={() => {}} />);
    expect(says('Dev Host did not accept the sign-in.')).toBe(true);
    expect(says('AUTH_FAILED')).toBe(false);
  });
});
