import { act, fireEvent, render, screen } from '@testing-library/react-native';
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
  it.each(['event', 'note'] as const)('under a %s a press reaches the content and Header', (kind) => {
    const clock = createTestClock(1_000);
    const onHeader = jest.fn();
    const onRow = jest.fn();
    // The Note came now.
    const notice = kind === 'note' ? { ...NOTICES.note, at: clock.now() } : NOTICES[kind];
    render(<Screen notice={notice} clock={clock} onHeader={onHeader} onRow={onRow} />);
    act(() => clock.advance(500));

    expect(screen.getByTestId(`notice-${kind}`)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Row'));
    expect(onRow).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('notice-dimmed')).toBeNull();

    fireEvent.press(screen.getByLabelText('Header button'));
    expect(onHeader).toHaveBeenCalledTimes(1);
  });

  it('takes a press on the Banner itself for an Event, once its pass-through ends', () => {
    const clock = createTestClock(0);
    const onPress = jest.fn();
    render(
      <NoticeLayer
        notices={[{ ...NOTICES.event, close: { by: 'action', actions: [{ ...fix, onPress }] } }]}
        clock={clock}>
        <Text>Row</Text>
      </NoticeLayer>,
    );
    act(() => clock.advance(PASS_THROUGH_MS));
    fireEvent.press(screen.getByLabelText('Fix it'));
    expect(onPress).toHaveBeenCalledTimes(1);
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
      <NoticeLayer notices={[NOTICES.note]} clock={clock}>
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
    const view = render(page(NOTICES.note));
    act(() => clock.advance(500));
    act(() => clock.advance(PASS_THROUGH_MS));
    view.rerender(page({ ...NOTICES.event, close: { by: 'action', actions: [{ ...fix, onPress }] } }));
    fireEvent.press(screen.getByLabelText('Fix it'));
    expect(onPress).toHaveBeenCalledTimes(1);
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
