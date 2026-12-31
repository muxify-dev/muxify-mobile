import { HostKeyQuestion } from './host-key-question';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable } from 'react-native';

import type { Appearance } from '@/constants/app-theme';
import { coverOf } from '@/domain/cover';
import { createTestClock } from '@/lib/test-clock';
import type { DisconnectReason } from '@/tmux/disconnect-reason';
import { GRACE_MS, linkNotice, onEnd, UP, type Link } from '@/tmux/link-watch';

import { NoticeLayer } from './notice-layer';

jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));
jest.mock('@/settings/settings-context', () => ({
  useSettings: () => ({ palette: { background: '#000', secondaryLabel: '#888', destructive: '#f00', toolbarTint: '#fff', controlAccent: '#0af', rowSurface: '#222', separator: '#333' } as Appearance, appearance: 'dark' }),
}));

const LOST: DisconnectReason = { kind: 'transport-lost', detail: 'gone' };
const UNREACHABLE: DisconnectReason = { kind: 'host-unreachable', detail: 'no answer' };

/** The Link after the sshd stopped at 0 s and every try since failed, as the Attach runs it. */
function lostFor(seconds: number, reason: DisconnectReason = LOST): Link {
  let link: Link = onEnd(UP, reason, 0, 0.5);
  for (let at = 1; at <= seconds; at += 1) if ((link.kind === 'suspect' || link.kind === 'down') && link.retryAt <= at * 1000) link = onEnd(link, reason, at * 1000, 0.5);
  return link;
}

describe('the content while the link is down (R10)', () => {
  it.each([
    ['2 s into a drop, nothing is said', 2, false, false],
    ['2 s into a drop, with a key waiting, the Wait shows at once', 2, true, true],
    ['the Grace Time has passed: Down says a Wait', GRACE_MS / 1000 + 1, false, true],
    ['25 s into a drop', 25, false, true],
  ] as const)('%s, and a press on the content arrives', async (_name, seconds, actionWaits, wait) => {
    const clock = createTestClock(seconds * 1000);
    const link = lostFor(seconds);
    const onRow = jest.fn();
    const notice = linkNotice(link, clock.now(), actionWaits, { host: 'mac', onTryNow: jest.fn() });
    await render(
      <NoticeLayer notices={[]} clock={clock}>
        <Pressable onPress={onRow} accessibilityLabel="Row" />
      </NoticeLayer>,
    );
    await act(() => clock.advance(500));
    expect(notice !== null).toBe(wait);
    expect(screen.queryByTestId('notice-wait')).toBeNull();
    expect(screen.queryByTestId('notice-blocker')).toBeNull();
    expect(screen.queryByTestId('notice-dimmed')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Row'));
    expect(onRow).toHaveBeenCalledTimes(1);
  });

  it('is a Wait for a Host that did not answer too, never a Blocker', () => {
    const clock = createTestClock(30_000);
    expect(linkNotice(lostFor(30, UNREACHABLE), clock.now(), false, { host: 'mac', onTryNow: jest.fn() })).toMatchObject({ kind: 'busy' });
  });

  it('lets the user read a row and go Home without accepting a changed Host key', async () => {
    const cover = coverOf({
      missing: null, lookup: null,
      attach: { typing: { kind: 'waiting', for: 'host-key' }, step: 'attaching', paintedOnce: true },
      place: { hostName: 'mac', session: 'main' },
    });
    const onRow = jest.fn();
    const onAction = jest.fn();
    const clock = createTestClock(0);
    await render(
      <NoticeLayer notices={[]} clock={clock}>
        <HostKeyQuestion host="mac" cover={cover} fingerprint="SHA256:a" onAction={onAction} />
        <Pressable onPress={onRow} accessibilityLabel="Row" />
      </NoticeLayer>,
    );
    await act(() => clock.advance(500));
    await fireEvent.press(screen.getByLabelText('Row'));
    expect(onRow).toHaveBeenCalledTimes(1);
    expect(onAction).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Review'));
    expect(screen.getByText('SHA256:a')).toBeTruthy();
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByText('Accept new key')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('go-home'));
    expect(onAction.mock.calls).toEqual([['go-home']]);
  });

  it.each(['authentication', 'session-ended'] as const)('keeps the content usable after %s', async (kind) => {
    const refused: DisconnectReason = { kind, detail: 'refused' };
    const link = onEnd(UP, refused, 0, 0.5);
    expect(link.kind).toBe('refused');
    const cover = coverOf({
      missing: null, lookup: null,
      attach: { typing: { kind: 'stopped', reason: refused }, step: 'attaching', paintedOnce: true },
      place: { hostName: 'mac', session: 'main' },
    });
    const clock = createTestClock(0);
    const onRow = jest.fn();
    await render(
      <NoticeLayer notices={[]} clock={clock}>
        <HostKeyQuestion host="mac" cover={cover} onAction={jest.fn()} />
        <Pressable onPress={onRow} accessibilityLabel="Row" />
      </NoticeLayer>,
    );
    expect(screen.queryByTestId('host-key-question')).toBeNull();
    expect(screen.queryByTestId('notice-dimmed')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Row'));
    expect(onRow).toHaveBeenCalledTimes(1);
  });
});
