import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Text } from 'react-native';

import { AppPalettes } from '@/constants/app-theme';
import { NoticeLayer, PASS_THROUGH_MS } from '@/components/notice-layer';
import { createComposer } from '@/composer/composer';
import type { ComposerDestination } from '@/composer/types';
import { createTestClock } from '@/lib/test-clock';
import type { Attach, Paste } from '@/tmux/attach';
import type { AttachHolder } from '@/tmux/attach-holder';

import { useRaisedNotices, type Raise } from './use-raised-notices';
import { pasteInto, useTerminalActions } from './use-terminal-actions';

jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));
jest.mock('@/settings/settings-context', () => ({
  useSettings: () => ({ palette: mockPalette, appearance: 'dark' }),
}));
jest.mock('@/lib/confirm-run-lines', () => ({ confirmRunLines: async () => true }));

const mockPalette = AppPalettes.dark;

/** An Attach on Session `work`, with the Panes %1 and %2 of one Window. Each test sets what its verbs do. */
function fakeAttach() {
  const live = { sessionName: 'work', active: '%1', panes: ['%1', '%2'], typing: 'open' };
  const attach = {
    live,
    composer: createComposer(() => ({}) as ComposerDestination),
    state: () => ({
      sessionName: live.sessionName,
      typing: { kind: live.typing },
      topology: {
        panes: live.panes.map((id) => ({ id })),
        activePane: live.panes.includes(live.active) ? { id: live.active } : undefined,
      },
    }),
    split: jest.fn<Promise<void>, ['right' | 'down']>(),
    newWindow: jest.fn<Promise<void>, []>(),
    paste: jest.fn<Promise<void>, [Paste, unknown]>(async () => {}),
    selectPane: jest.fn((id: string) => {
      live.active = id;
      return true;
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
  const shown = useTerminalActions({
    attach: attach as unknown as Attach,
    holder: holder as unknown as AttachHolder,
    goHome,
    showVerb: (_doing, verb) => verb(),
    raise: raised,
  });
  useEffect(() => {
    actions = shown;
    raise = raised;
  });
  return <NoticeLayer notices={notices} clock={layerClock}><Text>Pane</Text></NoticeLayer>;
}

/** Lets the Promises of an action and its Event settle. */
const settle = () => act(async () => {});

/** The clock of the Screen Notices' layer. */
const layerClock = createTestClock(0);

/** A press on the Banner, once its pass-through has ended (ADR 0071). */
function pressOnBanner(label: string) {
  act(() => layerClock.advance(PASS_THROUGH_MS));
  fireEvent.press(screen.getByLabelText(label));
}

beforeEach(() => {
  attach = fakeAttach();
  holder = { current: () => attach as unknown as Attach, disconnect: jest.fn() };
  goHome = jest.fn();
  render(<Screen />);
});

describe('Try again on the Terminal menu', () => {
  it('splits the Pane the user first split, after the user went to another Pane', async () => {
    attach.split.mockRejectedValueOnce(new Error('no space for new pane')).mockResolvedValueOnce();
    act(() => actions.runVerb('split-right'));
    await settle();
    expect(screen.getByText('Could not split the Pane')).toBeTruthy();
    expect(screen.getByText('no space for new pane')).toBeTruthy();

    attach.live.active = '%2';
    pressOnBanner('Try again');
    await settle();
    expect(attach.selectPane).toHaveBeenCalledWith('%1');
    expect(attach.selectPane.mock.invocationCallOrder[0]).toBeLessThan(attach.split.mock.invocationCallOrder[1]);
    expect(attach.split).toHaveBeenCalledTimes(2);
    expect(attach.split).toHaveBeenLastCalledWith('right');
  });

  it('splits nothing when the Pane is gone, and says so without a Try again', async () => {
    attach.split.mockRejectedValueOnce(new Error('no space for new pane'));
    act(() => actions.runVerb('split-down'));
    await settle();

    attach.live.panes = ['%2'];
    attach.live.active = '%2';
    pressOnBanner('Try again');
    await settle();
    expect(attach.split).toHaveBeenCalledTimes(1);
    expect(screen.getByText('The Pane is gone.')).toBeTruthy();
    expect(screen.queryByLabelText('Try again')).toBeNull();
  });

  it('adds no Window to another Session the Terminal went to', async () => {
    attach.newWindow.mockRejectedValueOnce(new Error('index in use'));
    act(() => actions.runVerb('new-window'));
    await settle();
    expect(screen.getByText('Could not add a Window')).toBeTruthy();

    attach.live.sessionName = 'logs';
    pressOnBanner('Try again');
    await settle();
    expect(attach.newWindow).toHaveBeenCalledTimes(1);
    expect(screen.getByText('The Terminal is no longer on work.')).toBeTruthy();
  });

  it('adds the Window on Try again while the Terminal is on the same Session, in any Pane', async () => {
    attach.newWindow.mockRejectedValueOnce(new Error('index in use')).mockResolvedValueOnce();
    act(() => actions.runVerb('new-window'));
    await settle();
    attach.live.active = '%2';
    pressOnBanner('Try again');
    await settle();
    expect(attach.newWindow).toHaveBeenCalledTimes(2);
    expect(attach.selectPane).not.toHaveBeenCalled();
  });

  it('disconnects on Try again, and then goes to the Host', async () => {
    holder.disconnect.mockRejectedValueOnce(new Error('Broken pipe')).mockResolvedValueOnce();
    act(() => actions.disconnect());
    await settle();
    expect(screen.getByText('Could not disconnect')).toBeTruthy();
    expect(goHome).not.toHaveBeenCalled();

    pressOnBanner('Try again');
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
    act(paste);
    await settle();
    expect(screen.getByText('Could not paste')).toBeTruthy();

    pressOnBanner('Try again');
    await settle();
    expect(attach.paste).toHaveBeenCalledTimes(2);
    expect(attach.paste.mock.calls[1]?.[0]).toEqual({ kind: 'text', text: 'make test' });
  });

  it('says why when the Pane no longer takes keys, rather than pasting nothing', async () => {
    const paste = () => void pasteInto(() => null, raise, text, paste);
    act(paste);
    await settle();
    expect(screen.getByText('The Pane does not take keys now.')).toBeTruthy();
    expect(screen.getByLabelText('Try again')).toBeTruthy();
  });

  it('offers no Try again for an image, whose file is gone', async () => {
    attach.paste.mockRejectedValueOnce(new Error('No Connection'));
    const dispose = jest.fn();
    const image = async (): Promise<Paste> => ({ kind: 'image', file: { dispose } as unknown as Extract<Paste, { kind: 'image' }>['file'] });
    act(() => void pasteInto(() => attach as unknown as Attach, raise, image));
    await settle();
    expect(screen.getByText('Could not paste')).toBeTruthy();
    expect(screen.queryByLabelText('Try again')).toBeNull();
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});

describe('Paste Path from the Go to sheet', () => {
  it('types the path at the prompt of the active Pane in the Terminal View, quoted for the shell, and sends nothing', async () => {
    act(() => actions.pastePath('/work/my notes', 'terminal'));
    await settle();
    expect(attach.paste).toHaveBeenCalledTimes(1);
    expect(attach.paste.mock.calls[0]?.[0]).toEqual({ kind: 'text', text: "'/work/my notes'" });
    expect(attach.composer.draft('%1').text).toBe('');
  });

  it('types a plain path as it is', async () => {
    act(() => actions.pastePath('/work/game_server.git', 'terminal'));
    await settle();
    expect(attach.paste.mock.calls[0]?.[0]).toEqual({ kind: 'text', text: '/work/game_server.git' });
  });

  it('says why when the Pane does not take keys, and pastes on Try again once it does', async () => {
    attach.live.typing = 'waiting';
    act(() => actions.pastePath('/work/api', 'terminal'));
    await settle();
    expect(screen.getByText('The Pane does not take keys now.')).toBeTruthy();

    attach.live.typing = 'open';
    pressOnBanner('Try again');
    await settle();
    expect(attach.paste.mock.calls[0]?.[0]).toEqual({ kind: 'text', text: '/work/api' });
  });

  it('puts the raw path in the Composer Draft of the active Pane in the Chat View, after its text, and sends nothing', async () => {
    act(() => actions.pastePath('/work/my notes', 'chat'));
    expect(attach.composer.draft('%1').text).toBe('/work/my notes');

    act(() => attach.composer.edit('%1', 'look at'));
    act(() => actions.pastePath('/work/api', 'chat'));
    expect(attach.composer.draft('%1').text).toBe('look at /work/api');

    act(() => attach.composer.edit('%1', 'look at\n'));
    act(() => actions.pastePath('/work/api', 'chat'));
    expect(attach.composer.draft('%1').text).toBe('look at\n/work/api');
    expect(attach.composer.draft('%2').text).toBe('');
    expect(attach.paste).not.toHaveBeenCalled();
  });
});
