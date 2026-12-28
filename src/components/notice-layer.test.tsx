import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Appearance } from '@/constants/app-theme';
import { troubleNotice, type NoticeAction, type ScreenNotice } from '@/domain/screen-notice';
import { createTestClock } from '@/lib/test-clock';

import { NoticeLayer, PASS_THROUGH_MS } from './notice-layer';

jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
// The theme module loads the app's CSS, which Jest cannot read; the Banner needs only its fonts.
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));

jest.mock('@/settings/settings-context', () => ({
  useSettings: () => ({ palette: mockPalette, appearance: 'dark' }),
}));

const mockPalette = {
  secondaryLabel: '#888', destructive: '#f00', toolbarTint: '#fff', controlAccent: '#0af', rowSurface: '#222', separator: '#333', background: '#000',
} as Appearance;

const noop = () => {};
const fix = { id: 'fix', label: 'Fix it', onPress: noop };
const NOTICES = {
  wait: { kind: 'wait', key: 'w', title: 'Reading…' },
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
      <NoticeLayer notices={[notice]} clock={clock}>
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
    // The Note came now.
    const notice = kind === 'note' ? { ...NOTICES.note, at: clock.now() } : NOTICES[kind];
    render(<Screen notice={notice} clock={clock} onHeader={onHeader} onRow={onRow} />);
    // A Wait shows 0.5 s after the layer first has it.
    act(() => clock.advance(500));

    expect(screen.getByTestId(`notice-${kind}`)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Row'));
    expect(onRow).toHaveBeenCalledTimes(arrives ? 1 : 0);
    expect(screen.queryByTestId('notice-dimmed') !== null).toBe(!arrives);

    fireEvent.press(screen.getByLabelText('Header button'));
    expect(onHeader).toHaveBeenCalledTimes(1);
  });

  it('takes a press on the Banner itself under a Blocker, once its pass-through ends', () => {
    const clock = createTestClock(0);
    const onPress = jest.fn();
    render(
      <NoticeLayer
        notices={[{ ...NOTICES.blocker, actions: [{ ...fix, onPress }] }]}
        clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    act(() => clock.advance(PASS_THROUGH_MS));
    fireEvent.press(screen.getByLabelText('Fix it'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('takes a press on the live part of a screen under a Blocker', () => {
    const onPress = jest.fn();
    render(
      <NoticeLayer
        notices={[NOTICES.blocker]}
        clock={createTestClock(0)}
        live={<Pressable onPress={onPress} accessibilityLabel="Go Home" />}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    fireEvent.press(screen.getByLabelText('Go Home'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('the timing of a Screen Notice', () => {
  it('shows a Wait 0.5 s after it starts, and not before', () => {
    const clock = createTestClock(1_000);
    render(
      <NoticeLayer notices={[NOTICES.wait]} clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    expect(screen.queryByTestId('notice-wait')).toBeNull();
    act(() => clock.advance(499));
    expect(screen.queryByTestId('notice-wait')).toBeNull();
    act(() => clock.advance(1));
    expect(screen.getByTestId('notice-wait')).toBeTruthy();
  });

  it('says under a Wait that it takes too long, by itself, and starts again for the next Wait', () => {
    const clock = createTestClock(1_000);
    const layer = (notices: ScreenNotice[]) => <NoticeLayer notices={notices} clock={clock}><Text>Row</Text></NoticeLayer>;
    const { rerender } = render(layer([NOTICES.wait]));
    act(() => clock.advance(500));
    expect(screen.getByLabelText('Reading…')).toBeTruthy();
    act(() => clock.advance(7_500));
    expect(screen.getByLabelText('Reading…. This is taking longer than usual.')).toBeTruthy();
    act(() => clock.advance(10_000));
    expect(screen.getByLabelText('Reading…. This is taking too long. Something may be wrong.')).toBeTruthy();
    rerender(layer([{ ...NOTICES.wait, key: 'next' }]));
    expect(screen.getByLabelText('Reading…')).toBeTruthy();
  });

  it('tells the source that a Note is over after 4 s', () => {
    const clock = createTestClock(1_000);
    const onGone = jest.fn();
    render(
      <NoticeLayer notices={[{ ...NOTICES.note, at: clock.now(), onGone }]} clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    act(() => clock.advance(3_999));
    expect(onGone).not.toHaveBeenCalled();
    act(() => clock.advance(1));
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it('tells the source once, and again for the same key only after the key left', () => {
    const clock = createTestClock(1_000);
    const onGone = jest.fn();
    const layer = (notices: ScreenNotice[]) => (
      <NoticeLayer notices={notices} clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>
    );
    const note: ScreenNotice = { ...NOTICES.note, at: clock.now(), onGone };
    const view = render(layer([note]));
    act(() => clock.advance(4_000));
    view.rerender(layer([note]));
    act(() => clock.advance(1_000));
    expect(onGone).toHaveBeenCalledTimes(1);

    view.rerender(layer([]));
    view.rerender(layer([{ ...note, at: clock.now() - 4_000 }]));
    expect(onGone).toHaveBeenCalledTimes(2);
  });

  it('leaves no timer behind when it unmounts', () => {
    const clock = createTestClock(1_000);
    const view = render(
      <NoticeLayer notices={[NOTICES.wait]} clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    expect(clock.pending()).toBe(1);
    view.unmount();
    expect(clock.pending()).toBe(0);
  });
});

describe('a new Banner lets touches through (ADR 0071)', () => {
  it('lets touches through a new Banner for 0.5 s, then takes them', () => {
    const clock = createTestClock(1_000);
    const onClose = jest.fn();
    render(
      <NoticeLayer notices={[{ ...NOTICES.event, close: { by: 'x', onClose, actions: [] } }]} clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    fireEvent.press(screen.getByLabelText('Close'));
    act(() => clock.advance(499));
    fireEvent.press(screen.getByLabelText('Close'));
    expect(onClose).not.toHaveBeenCalled();
    act(() => clock.advance(1));
    fireEvent.press(screen.getByLabelText('Close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('takes touches at once on a Banner that changes in place', () => {
    const clock = createTestClock(1_000);
    const onPress = jest.fn();
    const page = (notice: ScreenNotice) => (
      <NoticeLayer notices={[notice]} clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>
    );
    const view = render(page(NOTICES.wait));
    // The Wait shows after 0.5 s, and its pass-through ends 0.5 s later.
    act(() => clock.advance(500));
    act(() => clock.advance(PASS_THROUGH_MS));
    view.rerender(page({ ...NOTICES.blocker, actions: [{ ...fix, onPress }] }));
    fireEvent.press(screen.getByLabelText('Fix it'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('the layer owns when a Wait began', () => {
  it('times a Wait from the render that first has its key, and again after the key leaves', async () => {
    const clock = createTestClock(1_000);
    const layer = (notices: ScreenNotice[]) => (
      <NoticeLayer notices={notices} clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>
    );
    const view = render(layer([NOTICES.wait]));
    act(() => clock.advance(600));
    expect(screen.getByTestId('notice-wait')).toBeTruthy();

    view.rerender(layer([]));
    await waitFor(() => expect(screen.queryByTestId('notice-wait')).toBeNull());
    view.rerender(layer([NOTICES.wait]));
    expect(screen.queryByTestId('notice-wait')).toBeNull();
    act(() => clock.advance(500));
    expect(screen.getByTestId('notice-wait')).toBeTruthy();
  });
});

describe('a Blocker over an Event (D10)', () => {
  it('shows the Event that was held under a Blocker once the Blocker clears', () => {
    const clock = createTestClock(1_000);
    const view = render(
      <NoticeLayer notices={[NOTICES.event, NOTICES.blocker]} clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    expect(screen.getByText('Could not reach Dev')).toBeTruthy();
    expect(screen.queryByText('Could not paste')).toBeNull();
    view.rerender(
      <NoticeLayer notices={[NOTICES.event]} clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    expect(screen.getByText('Could not paste')).toBeTruthy();
  });
});

describe('the lock of the content', () => {
  it('locks the content for a screen that says so, under any notice, and not for a Wait of its own', () => {
    const clock = createTestClock(1_000);
    const view = render(
      <NoticeLayer notices={[]} clock={clock} locked>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    expect(screen.getByTestId('notice-dimmed')).toBeTruthy();
    view.rerender(
      <NoticeLayer notices={[NOTICES.wait]} clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    expect(screen.queryByTestId('notice-dimmed')).toBeNull();
  });
});

describe('the actions of a Banner', () => {
  const colorOf = (label: string) => StyleSheet.flatten(screen.getByText(label).props.style).color;
  const hold = (...actions: readonly [NoticeAction, NoticeAction]) => (
    <NoticeLayer
      notices={[{ kind: 'event', key: 'e', title: 'Not sent', at: 0, close: { by: 'action', actions } }]}
      clock={createTestClock(0)}>
      <Text>Row</Text>
    </NoticeLayer>
  );

  it('asks for the first action, and draws the others quiet', () => {
    render(hold({ ...fix, id: 'a', label: 'Discard' }, { ...fix, id: 'b', label: 'Retry' }));
    expect(colorOf('Discard')).toBe(mockPalette.controlAccent);
    expect(colorOf('Retry')).toBe(mockPalette.secondaryLabel);
  });

  it('asks for the action that the notice marks, though it comes last', () => {
    render(hold({ ...fix, id: 'd', label: 'Discard', prominent: false }, { ...fix, id: 's', label: 'Send' }));
    expect(colorOf('Send')).toBe(mockPalette.controlAccent);
    expect(colorOf('Discard')).toBe(mockPalette.secondaryLabel);
  });
});

describe("tmux's words for a command that failed", () => {
  it('shows them with ✕ only, and ✕ closes them', () => {
    const clock = createTestClock(0);
    const onClose = jest.fn();
    render(
      <NoticeLayer notices={[troubleNotice({ text: 'select-pane: no such pane', at: 0 }, onClose)!]} clock={clock}>
        <Text>Pane</Text>
      </NoticeLayer>,
    );
    act(() => clock.advance(PASS_THROUGH_MS));
    expect(screen.getByText('select-pane: no such pane')).toBeTruthy();
    expect(screen.queryByLabelText('Try again')).toBeNull();
    fireEvent.press(screen.getByLabelText('Close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows nothing when there is no trouble', () => {
    expect(troubleNotice(null, noop)).toBeNull();
    // A lost Selection reports and goes by itself, as a Note.
    expect(troubleNotice({ text: 'Could not read the Pane to select text', at: 5, note: true }, noop)).toMatchObject({
      kind: 'note',
      title: 'Could not read the Pane to select text',
    });
  });
});
