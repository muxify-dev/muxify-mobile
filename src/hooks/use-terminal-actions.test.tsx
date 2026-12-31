import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Text } from 'react-native';

import { usePaneLoading } from '@/components/pane-loading';
import { PlaceholderPane } from '@/components/placeholder-pane';
import { CHROME } from '@/constants/app-theme';
import { NoticeLayer, PASS_THROUGH_MS } from '@/components/notice-layer';
import { createComposer } from '@/composer/composer';
import type { ComposerDestination } from '@/composer/types';
import { createTestClock } from '@/lib/test-clock';
import { systemClock } from '@/lib/clock';
import type { VerbFate, VerbWatch } from '@/outbox/verb-lane';
import type { Attach, OnFate, Paste } from '@/tmux/attach';
import type { AttachHolder } from '@/tmux/attach-holder';
import { sessionSwitch } from '@/tmux/session-switch';

import { useRaisedNotices, type Raise } from './use-raised-notices';
import { pasteInto, PLACEHOLDER_SLIDE_LIMIT_MS, useTerminalActions } from './use-terminal-actions';

jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({}) }));
jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));
jest.mock('@/settings/settings-context', () => ({
  useSettings: () => ({ palette: mockPalette, appearance: 'dark' }),
}));
jest.mock('@/lib/confirm-run-lines', () => ({ confirmRunLines: async () => true }));

const mockPalette = CHROME;

/** An Attach on Session `work`, with the Panes %1 and %2 of one Window. Each test sets what its verbs do. */
function fakeAttach() {
  const live = {
    sessionName: 'work', sessionId: '$1' as string | null, topic: { id: 'login', view: { kind: 'shown', topic: { sessions: [{ id: '$1', name: 'work' }] } } },
    active: '%1', panes: ['%1', '%2'], typing: 'open', waitFor: 'switching', zoomed: false,
  };
  const attach = {
    live,
    reconnect: jest.fn(),
    composer: createComposer(() => ({}) as ComposerDestination),
    state: () => ({
      sessionName: live.sessionName,
      sessionId: live.sessionId,
      topic: live.topic,
      zoomed: live.zoomed,
      typing: { kind: live.typing, for: live.waitFor },
      topology: {
        panes: live.panes.map((id) => ({ id })),
        activePane: live.panes.includes(live.active) ? { id: live.active } : undefined,
      },
    }),
    // tmux made the Pane, unless a test says otherwise.
    split: jest.fn<Promise<void>, ['right' | 'down', OnFate?, VerbWatch?]>(async (_direction, onFate) => { onFate?.({ kind: 'made', paneId: '%3' }); }),
    newWindow: jest.fn<Promise<void>, [((fate: VerbFate) => void)?, VerbWatch?]>(async (onFate) => { onFate?.({ kind: 'made', paneId: '%4' }); }),
    paste: jest.fn<Promise<void>, [Paste, unknown]>(async () => {}),
    selectPane: jest.fn((id: string) => {
      live.active = id;
      return 'now';
    }),
  };
  return attach;
}

let attach: ReturnType<typeof fakeAttach>;
let holder: { current: () => Attach | null; disconnect: jest.Mock<Promise<void>, []> };
let goHome: jest.Mock;
let actions: ReturnType<typeof useTerminalActions>;
let raise: Raise;

function Screen() {
  const { raise: raised, notices } = useRaisedNotices('terminal-action');
  const loading = usePaneLoading(true);
  const shown = useTerminalActions({
    attach: attach as unknown as Attach,
    holder: holder as unknown as AttachHolder,
    goHome,
    raise: raised,
  });
  useEffect(() => {
    actions = shown;
    raise = raised;
  });
  return <NoticeLayer notices={notices} clock={layerClock}>
    <Text>Pane</Text>
    {shown.making.map((row) => <PlaceholderPane key={row.target} placeholder={row.placeholder} status={row}
      foreground="#fff" dim="#777" typed="" animation={loading} accent="#0af" />)}
  </NoticeLayer>;
}

/** Lets the Promises of an action and its Event settle. */
const settle = () => act(async () => {});

/** The clock of the Screen Notices' layer. */
const layerClock = createTestClock(0);

/** A press on the Banner, once its pass-through has ended (ADR 0071). */
async function pressOnBanner(label: string) {
  await act(() => layerClock.advance(PASS_THROUGH_MS));
  await fireEvent.press(screen.getByLabelText(label));
}

beforeEach(async () => {
  jest.spyOn(systemClock, 'now').mockImplementation(layerClock.now);
  jest.spyOn(systemClock, 'after').mockImplementation(layerClock.after);
  attach = fakeAttach();
  holder = { current: () => attach as unknown as Attach, disconnect: jest.fn() };
  goHome = jest.fn();
  await render(<Screen />);
});

afterEach(() => jest.restoreAllMocks());

describe('the Placeholder of a verb that tmux has not answered', () => {
  /** A split that tmux answers when the test says. */
  function held() {
    const ends: ((fate: VerbFate) => void)[] = [];
    attach.split.mockImplementation(async (_direction, onFate) => { ends.push(onFate ?? (() => {})); });
    return { answer: (index: number, fate: VerbFate) => act(async () => { ends[index]({ ...fate } as VerbFate); }) };
  }

  it('shows one Placeholder Pane for each tap, in the frame of the tap, and drops each when its verb ends', async () => {
    const tmux = held();
    await act(() => actions.runVerb('split-right'));
    expect(actions.making.map((each) => each.placeholder)).toEqual([{ kind: 'pane', session: 'work', direction: 'right' }]);
    await act(() => actions.runVerb('split-down'));
    await act(() => actions.runVerb('split-down'));
    expect(actions.making.map((each) => each.placeholder.kind === 'pane' && each.placeholder.direction)).toEqual(['right', 'down', 'down']);

    await tmux.answer(1, { kind: 'made', paneId: '%3' });
    expect(actions.making).toHaveLength(2);
    await tmux.answer(0, { kind: 'made', paneId: '%4' });
    await tmux.answer(2, { kind: 'dropped', reason: 'there was no Connection' });
    expect(screen.getByText('there was no Connection')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Close'));
    expect(actions.making).toEqual([]);
    expect(screen.queryByText('Could not split the Pane')).toBeNull();
  });

  it('slides over the old Pane to its end with Zoom on, also when tmux answers first', async () => {
    const tmux = held();
    attach.live.zoomed = true;
    await act(() => actions.runVerb('split-right'));
    expect(actions.making[0].slidesOver).toBe('%1');

    await tmux.answer(0, { kind: 'made', paneId: '%3' });
    expect(actions.making[0].slidesOver).toBe('%1');
    await act(() => actions.making[0].slid());
    expect(actions.making).toEqual([]);
  });

  it('goes also when the slide never says that it ended', async () => {
    const tmux = held();
    attach.live.zoomed = true;
    await act(() => actions.runVerb('split-right'));
    await tmux.answer(0, { kind: 'made', paneId: '%3' });
    await act(() => layerClock.advance(PLACEHOLDER_SLIDE_LIMIT_MS - 1));
    expect(actions.making[0].slidesOver).toBe('%1');
    await act(() => layerClock.advance(1));
    expect(actions.making).toEqual([]);
  });

  it('waits at rest for a tmux that is slower than the slide', async () => {
    const tmux = held();
    attach.live.zoomed = true;
    await act(() => actions.runVerb('split-down'));
    await act(() => actions.making[0].slid());
    expect(actions.making.map((each) => each.slidesOver)).toEqual([null]);
    await tmux.answer(0, { kind: 'made', paneId: '%3' });
    expect(actions.making).toEqual([]);
  });

  it('says why as an Event when the user went back before tmux refused, and leaves no Placeholder', async () => {
    let end: OnFate = () => {};
    attach.split.mockImplementation(async (_direction, onFate) => { end = onFate ?? end; });
    await act(() => actions.runVerb('split-right'));
    await act(async () => { end({ kind: 'refused', error: 'no space for new pane' }, true); });
    expect(actions.making).toEqual([]);
    expect(screen.getByText('Could not split the Pane')).toBeTruthy();
    expect(screen.getByText('No space for a new Pane')).toBeTruthy();
  });

  it('shows a Window Placeholder for New Window', async () => {
    attach.newWindow.mockImplementation(() => new Promise(() => {}));
    await act(() => actions.runVerb('new-window'));
    expect(actions.making.map((each) => each.placeholder)).toEqual([{ kind: 'window', session: 'work' }]);
  });

  it.each(['no space for new pane', 'no space for a new pane'])('keeps the refusal in the Placeholder until Close: %s', async (error) => {
    const tmux = held();
    await act(() => actions.runVerb('split-right'));
    await tmux.answer(0, { kind: 'refused', error });
    await settle();
    expect(actions.making).toHaveLength(1);
    expect(screen.queryByText('Could not split the Pane')).toBeNull();
    expect(screen.getByText('No space for a new Pane')).toHaveStyle({ backgroundColor: '#ffc9c5' });
    expect(screen.queryByLabelText('Try again')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Close'));
    expect(actions.making).toEqual([]);
  });

  it('keeps one frame for the wait, the error and the new attempt, and Close cancels it', async () => {
    const tmux = held();
    attach.live.waitFor = 'reconnecting';
    attach.live.typing = 'waiting';
    await act(() => actions.runVerb('split-down'));
    const target = actions.making[0].target;
    expect(screen.getByText('New Pane waits')).toHaveStyle({ backgroundColor: '#ffd9a0' });
    await tmux.answer(0, { kind: 'dropped', reason: 'tmux did not run it within 30 s' });
    expect(screen.getByText('Not split: no link for 30 s')).toHaveStyle({ backgroundColor: '#ffc9c5' });
    const retry = actions.making[0].retry!;
    await act(() => { retry(); retry(); });
    expect(attach.split).toHaveBeenCalledTimes(2);
    expect(attach.reconnect).toHaveBeenCalledTimes(1);
    expect(actions.making[0].target).toBe(target);
    expect(screen.getByText('Waiting for link…')).toBeTruthy();
    const watch = attach.split.mock.calls[1][2]!;
    await fireEvent.press(screen.getByLabelText('Close'));
    expect(watch.signal.aborted).toBe(true);
    expect(actions.making).toEqual([]);
  });

  it('reports an unanswered send without offering to repeat it', async () => {
    const tmux = held();
    await act(() => actions.runVerb('split-down'));
    const watch = attach.split.mock.calls[0][2]!;
    const close = actions.making[0].close;
    await act(() => { watch.show('sending'); close(); });
    expect(watch.signal.aborted).toBe(false);
    expect(screen.getByLabelText('Splitting…')).toBeTruthy();
    await act(() => watch.show('unknown'));
    expect(screen.getByText('Not known yet')).toHaveStyle({ backgroundColor: '#ffd9a0' });
    expect(screen.getByText('The app checks when the link is back.')).toBeTruthy();
    expect(screen.queryByLabelText('Try again')).toBeNull();
    await tmux.answer(0, { kind: 'made', paneId: '%3' });
    expect(actions.making).toEqual([]);
  });
});

describe('Try again on the Terminal menu', () => {
  it('splits the Pane the user first split, after the user went to another Pane', async () => {
    attach.split.mockRejectedValueOnce(new Error('no space for new pane'));
    await act(() => actions.runVerb('split-right'));
    await settle();
    expect(screen.queryByText('Could not split the Pane')).toBeNull();
    expect(screen.getByText('no space for new pane')).toBeTruthy();

    attach.live.active = '%2';
    await fireEvent.press(screen.getByLabelText('Try again'));
    await settle();
    await act(() => layerClock.advance(1000));
    expect(attach.selectPane).toHaveBeenCalledWith('%1');
    expect(attach.selectPane.mock.invocationCallOrder[0]).toBeLessThan(attach.split.mock.invocationCallOrder[1]);
    expect(attach.split).toHaveBeenCalledTimes(2);
    expect(attach.split).toHaveBeenLastCalledWith('right', expect.any(Function), expect.any(Object));
  });

  it('never queues a Pane pick to retry a Split on an inactive Pane while offline', async () => {
    attach.split.mockRejectedValueOnce(new Error('no reply'));
    await act(() => actions.runVerb('split-down'));
    await settle();
    attach.live.active = '%2';
    attach.live.typing = 'waiting';
    attach.live.waitFor = 'reconnecting';
    await fireEvent.press(screen.getByLabelText('Try again'));
    await settle();
    await act(() => layerClock.advance(1000));
    expect(attach.selectPane).not.toHaveBeenCalled();
    expect(attach.split).toHaveBeenCalledTimes(1);
    expect(screen.getByText('The Pane is no longer active.')).toBeTruthy();
  });

  it('splits nothing when the Pane is gone, and says so without a Try again', async () => {
    attach.split.mockRejectedValueOnce(new Error('no space for new pane'));
    await act(() => actions.runVerb('split-down'));
    await settle();

    attach.live.panes = ['%2'];
    attach.live.active = '%2';
    await fireEvent.press(screen.getByLabelText('Try again'));
    await settle();
    await act(() => layerClock.advance(1000));
    expect(attach.split).toHaveBeenCalledTimes(1);
    expect(screen.getByText('The Pane is gone.')).toBeTruthy();
    expect(screen.queryByLabelText('Try again')).toBeNull();
  });

  it('adds no Window to another Session the Terminal went to', async () => {
    attach.newWindow.mockRejectedValueOnce(new Error('index in use'));
    await act(() => actions.runVerb('new-window'));
    await settle();
    expect(screen.getByText('index in use')).toBeTruthy();

    attach.live.sessionName = 'logs';
    await fireEvent.press(screen.getByLabelText('Try again'));
    await settle();
    await act(() => layerClock.advance(1000));
    expect(attach.newWindow).toHaveBeenCalledTimes(1);
    expect(screen.getByText('The Terminal is no longer on work.')).toBeTruthy();
  });

  it('does not retry on a replacement Session with the same name', async () => {
    attach.newWindow.mockRejectedValueOnce(new Error('index in use'));
    await act(() => actions.runVerb('new-window'));
    await settle();
    attach.live.sessionId = '$2';
    await fireEvent.press(screen.getByLabelText('Try again'));
    await settle();
    await act(() => layerClock.advance(1000));
    expect(attach.newWindow).toHaveBeenCalledTimes(1);
    expect(screen.getByText('The Terminal is no longer on work.')).toBeTruthy();
  });

  it('adds the Window on Try again while the Terminal is on the same Session, in any Pane', async () => {
    attach.newWindow.mockRejectedValueOnce(new Error('index in use'));
    await act(() => actions.runVerb('new-window'));
    await settle();
    attach.live.active = '%2';
    await fireEvent.press(screen.getByLabelText('Try again'));
    await settle();
    await act(() => layerClock.advance(1000));
    expect(attach.newWindow).toHaveBeenCalledTimes(2);
    expect(attach.selectPane).not.toHaveBeenCalled();
  });

  it.each([
    ['another Attach', () => { attach = fakeAttach(); }],
    ['another Session before tmux names its id', () => { attach.live.sessionName = 'logs'; attach.live.sessionId = null; }],
    ['a replacement Session with the same name', () => { attach.live.sessionId = '$2'; }],
    ['another Topic', () => { attach.live.topic.id = 'search'; }],
  ] as const)('a late Settle leaves %s open', async (_, move) => {
    const done = actions.disconnect;
    move();
    await act(done);
    await settle();
    expect(holder.disconnect).not.toHaveBeenCalled();
    expect(goHome).not.toHaveBeenCalled();
  });

  it('a late Settle does not cancel a Session pick that is still in progress', async () => {
    const move = sessionSwitch(holder as unknown as AttachHolder);
    move.pick();
    await act(actions.disconnect);
    move.cancel();
    await settle();
    expect(holder.disconnect).not.toHaveBeenCalled();
    expect(goHome).not.toHaveBeenCalled();
  });

  it('a retry after Settle leaves the next Session open', async () => {
    holder.disconnect.mockRejectedValueOnce(new Error('Broken pipe'));
    await act(actions.disconnect);
    await settle();
    attach = fakeAttach();
    await pressOnBanner('Try again');
    await settle();
    expect(holder.disconnect).toHaveBeenCalledTimes(1);
    expect(goHome).not.toHaveBeenCalled();
  });

  it('stays on an Attach opened before the old disconnect finishes', async () => {
    holder.disconnect.mockResolvedValueOnce();
    await act(() => {
      actions.disconnect();
      attach = fakeAttach();
    });
    await settle();
    expect(holder.disconnect).toHaveBeenCalledTimes(1);
    expect(goHome).not.toHaveBeenCalled();
  });

  it('recognizes the Session that Settle renames when only the Topic knew its id', async () => {
    attach.live.sessionId = null;
    await screen.rerender(<Screen />);
    const done = actions.disconnect;
    attach.live.sessionId = '$1';
    attach.live.sessionName = 'short';
    holder.disconnect.mockImplementationOnce(async () => { holder.current = () => null; });
    await act(done);
    await settle();
    expect(goHome).toHaveBeenCalledTimes(1);
  });

  it('goes Home when Settle stops the Session before the Host replies', async () => {
    attach.live.sessionId = null;
    holder.disconnect.mockImplementationOnce(async () => { holder.current = () => null; });
    await act(actions.disconnect);
    await settle();
    expect(goHome).toHaveBeenCalledTimes(1);
  });

  it('goes Home on Try again when the holder cleared the Attach before close failed', async () => {
    holder.disconnect.mockImplementationOnce(async () => {
      holder.current = () => null;
      throw new Error('Broken pipe');
    });
    await act(actions.disconnect);
    await settle();
    expect(goHome).not.toHaveBeenCalled();
    await pressOnBanner('Try again');
    await settle();
    expect(goHome).toHaveBeenCalledTimes(1);
    expect(holder.disconnect).toHaveBeenCalledTimes(1);
  });

  it('disconnects on Try again, and then goes to the Host', async () => {
    holder.disconnect.mockRejectedValueOnce(new Error('Broken pipe')).mockImplementationOnce(async () => { holder.current = () => null; });
    await act(() => actions.disconnect());
    await settle();
    expect(screen.getByText('Could not disconnect')).toBeTruthy();
    expect(goHome).not.toHaveBeenCalled();

    await pressOnBanner('Try again');
    await settle();
    expect(holder.disconnect).toHaveBeenCalledTimes(2);
    expect(goHome).toHaveBeenCalledTimes(1);
  });
});

describe('a paste that fails', () => {
  const text = async (): Promise<Paste> => ({ kind: 'text', text: 'make test' });

  it('pastes the same text into the same Pane on Try again', async () => {
    attach.paste.mockRejectedValueOnce(new Error('No Connection'));
    const destination = () => attach as unknown as Attach;
    const paste = () => void pasteInto(destination, raise, text, paste);
    await act(paste);
    await settle();
    expect(screen.getByText('Could not paste')).toBeTruthy();

    await pressOnBanner('Try again');
    await settle();
    expect(attach.paste).toHaveBeenCalledTimes(2);
    expect(attach.paste.mock.calls[1]?.[0]).toEqual({ kind: 'text', text: 'make test' });
  });

  it('says why when the Pane no longer takes keys, rather than pasting nothing', async () => {
    const paste = () => void pasteInto(() => null, raise, text, paste);
    await act(paste);
    await settle();
    expect(screen.getByText('The Pane does not take keys now.')).toBeTruthy();
    expect(screen.getByLabelText('Try again')).toBeTruthy();
  });

  it('offers no Try again for an image, whose file is gone', async () => {
    attach.paste.mockRejectedValueOnce(new Error('No Connection'));
    const dispose = jest.fn();
    const image = async (): Promise<Paste> => ({ kind: 'image', file: { dispose } as unknown as Extract<Paste, { kind: 'image' }>['file'] });
    await act(() => void pasteInto(() => attach as unknown as Attach, raise, image));
    await settle();
    expect(screen.getByText('Could not paste')).toBeTruthy();
    expect(screen.queryByLabelText('Try again')).toBeNull();
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});

describe('Paste Path from the Go to sheet', () => {
  it('types the path at the prompt of the active Pane in the Terminal View, quoted for the shell, and sends nothing', async () => {
    await act(() => actions.pastePath('/work/my notes', 'terminal'));
    await settle();
    expect(attach.paste).toHaveBeenCalledTimes(1);
    expect(attach.paste.mock.calls[0]?.[0]).toEqual({ kind: 'text', text: "'/work/my notes'" });
    expect(attach.composer.draft('%1').text).toBe('');
  });

  it('types a plain path as it is', async () => {
    await act(() => actions.pastePath('/work/game_server.git', 'terminal'));
    await settle();
    expect(attach.paste.mock.calls[0]?.[0]).toEqual({ kind: 'text', text: '/work/game_server.git' });
  });

  it('says why when the Pane does not take keys, and pastes on Try again once it does', async () => {
    attach.live.typing = 'waiting';
    await act(() => actions.pastePath('/work/api', 'terminal'));
    await settle();
    expect(screen.getByText('The Pane does not take keys now.')).toBeTruthy();

    attach.live.typing = 'open';
    await pressOnBanner('Try again');
    await settle();
    expect(attach.paste.mock.calls[0]?.[0]).toEqual({ kind: 'text', text: '/work/api' });
  });

  it('puts the raw path in the Composer Draft of the active Pane in the Chat View, after its text, and sends nothing', async () => {
    await act(() => actions.pastePath('/work/my notes', 'chat'));
    expect(attach.composer.draft('%1').text).toBe('/work/my notes');

    await act(() => attach.composer.edit('%1', 'look at'));
    await act(() => actions.pastePath('/work/api', 'chat'));
    expect(attach.composer.draft('%1').text).toBe('look at /work/api');

    await act(() => attach.composer.edit('%1', 'look at\n'));
    await act(() => actions.pastePath('/work/api', 'chat'));
    expect(attach.composer.draft('%1').text).toBe('look at\n/work/api');
    expect(attach.composer.draft('%2').text).toBe('');
    expect(attach.paste).not.toHaveBeenCalled();
  });
});
