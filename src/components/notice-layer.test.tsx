import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable, Text, View } from 'react-native';

import type { Appearance } from '@/constants/app-theme';
import type { ScreenNotice } from '@/domain/screen-notice';
import { createTestClock } from '@/lib/test-clock';

import { NoticeLayer, useNoticeInset } from './notice-layer';

jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
// The theme module loads the app's CSS, which Jest cannot read; the Banner needs only its fonts.
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));

const palette = {
  secondaryLabel: '#888', destructive: '#f00', toolbarTint: '#fff', controlAccent: '#0af', rowSurface: '#222', separator: '#333', background: '#000',
} as Appearance;

const noop = () => {};
const fix = { id: 'fix', label: 'Fix it', onPress: noop };
const NOTICES = {
  wait: { kind: 'wait', key: 'w', title: 'Reading…', since: 0 },
  blocker: { kind: 'blocker', key: 'b', title: 'Could not reach Dev', actions: [fix] },
  event: { kind: 'event', key: 'e', title: 'Could not paste', at: 0, close: { by: 'x', onClose: noop, actions: [] } },
  note: { kind: 'note', key: 'n', title: 'Log copied', at: 0, onGone: noop },
} as const satisfies Record<string, ScreenNotice>;

/** A screen: the Header, which the Stack draws outside the layer, and a row inside it. */
function Screen({ notice, clock, onHeader, onRow }: {
  notice: ScreenNotice; clock: ReturnType<typeof createTestClock>; onHeader: () => void; onRow: () => void;
}) {
  return (
    <View>
      <Pressable onPress={onHeader} accessibilityLabel="Header button" />
      <NoticeLayer notices={[notice]} palette={palette} appearance="dark" clock={clock}>
        <Pressable onPress={onRow} accessibilityLabel="Row" />
      </NoticeLayer>
    </View>
  );
}

describe('what the content under a Screen Notice can do (D14)', () => {
  it.each([
    ['a Wait', 'wait', true],
    ['an Event', 'event', true],
    ['a Note', 'note', true],
    ['a Blocker', 'blocker', false],
  ] as const)('under %s a press on the content arrives: %s', (_name, kind, arrives) => {
    const clock = createTestClock(1_000);
    const onHeader = jest.fn();
    const onRow = jest.fn();
    // The Wait started a second ago, so it shows; the Note came now.
    const notice = kind === 'note' ? { ...NOTICES.note, at: clock.now() } : NOTICES[kind];
    render(<Screen notice={notice} clock={clock} onHeader={onHeader} onRow={onRow} />);

    expect(screen.getByTestId(`notice-${kind}`)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Row'));
    expect(onRow).toHaveBeenCalledTimes(arrives ? 1 : 0);
    expect(screen.queryByTestId('notice-dimmed') !== null).toBe(!arrives);

    fireEvent.press(screen.getByLabelText('Header button'));
    expect(onHeader).toHaveBeenCalledTimes(1);
  });

  it('takes a press on the Banner itself under a Blocker', () => {
    const onPress = jest.fn();
    render(
      <NoticeLayer
        notices={[{ ...NOTICES.blocker, actions: [{ ...fix, onPress }] }]}
        palette={palette}
        appearance="dark"
        clock={createTestClock(0)}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    fireEvent.press(screen.getByLabelText('Fix it'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('takes a press on the live part of a screen under a Blocker', () => {
    const onPress = jest.fn();
    render(
      <NoticeLayer
        notices={[NOTICES.blocker]}
        palette={palette}
        appearance="dark"
        clock={createTestClock(0)}
        live={<Pressable onPress={onPress} accessibilityLabel="Go to Host" />}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    fireEvent.press(screen.getByLabelText('Go to Host'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('the timing of a Screen Notice', () => {
  it('shows a Wait 0.5 s after it starts, and not before', () => {
    const clock = createTestClock(1_000);
    render(
      <NoticeLayer notices={[{ ...NOTICES.wait, since: clock.now() }]} palette={palette} appearance="dark" clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    expect(screen.queryByTestId('notice-wait')).toBeNull();
    act(() => clock.advance(499));
    expect(screen.queryByTestId('notice-wait')).toBeNull();
    act(() => clock.advance(1));
    expect(screen.getByTestId('notice-wait')).toBeTruthy();
  });

  it('tells the source that a Note is over after 4 s', () => {
    const clock = createTestClock(1_000);
    const onGone = jest.fn();
    render(
      <NoticeLayer notices={[{ ...NOTICES.note, at: clock.now(), onGone }]} palette={palette} appearance="dark" clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    act(() => clock.advance(3_999));
    expect(onGone).not.toHaveBeenCalled();
    act(() => clock.advance(1));
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it('leaves no timer behind when it unmounts', () => {
    const clock = createTestClock(1_000);
    const view = render(
      <NoticeLayer notices={[{ ...NOTICES.wait, since: clock.now() }]} palette={palette} appearance="dark" clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    expect(clock.pending()).toBe(1);
    view.unmount();
    expect(clock.pending()).toBe(0);
  });
});

describe('the top space of a list', () => {
  function Inset() {
    return <Text>{`inset ${useNoticeInset()}`}</Text>;
  }

  it('is 0 with no Banner, and as tall as the Banner and its gap with one', () => {
    const clock = createTestClock(1_000);
    const view = render(
      <NoticeLayer notices={[]} palette={palette} appearance="dark" clock={clock}>
        <Inset />
      </NoticeLayer>,
    );
    expect(screen.getByText('inset 0')).toBeTruthy();
    view.rerender(
      <NoticeLayer notices={[NOTICES.event]} palette={palette} appearance="dark" clock={clock}>
        <Inset />
      </NoticeLayer>,
    );
    fireEvent(screen.getByTestId('notice-top'), 'layout', { nativeEvent: { layout: { height: 60 } } });
    expect(screen.getByText('inset 68')).toBeTruthy();
  });
});
