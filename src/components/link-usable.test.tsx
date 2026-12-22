import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable } from 'react-native';

import type { Appearance } from '@/constants/app-theme';
import { coverNotice, coverOf } from '@/domain/cover';
import { noticesOf } from '@/domain/screen-notice';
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

/** R10: the content of a screen under a lost link takes touches and is not dimmed; only a Refused link locks it. */
describe('the content while the link is down (R10)', () => {
  it.each([
    ['2 s into a drop, nothing is said', 2, false, false],
    ['2 s into a drop, with a key waiting, the Wait shows at once', 2, true, true],
    ['the Grace Time has passed: Down says a Wait', GRACE_MS / 1000 + 1, false, true],
    ['25 s into a drop', 25, false, true],
  ] as const)('%s, and a press on the content arrives', (_name, seconds, actionWaits, wait) => {
    const clock = createTestClock(seconds * 1000);
    const link = lostFor(seconds);
    const onRow = jest.fn();
    const notice = linkNotice(link, clock.now(), actionWaits, { host: 'mac', onTryNow: jest.fn() });
    render(
      <NoticeLayer notices={noticesOf(notice)} clock={clock}>
        <Pressable onPress={onRow} accessibilityLabel="Row" />
      </NoticeLayer>,
    );
    act(() => clock.advance(500));
    expect(screen.queryByTestId('notice-wait') !== null).toBe(wait);
    expect(screen.queryByTestId('notice-blocker')).toBeNull();
    expect(screen.queryByTestId('notice-dimmed')).toBeNull();
    fireEvent.press(screen.getByLabelText('Row'));
    expect(onRow).toHaveBeenCalledTimes(1);
  });

  it('is a Wait for a Host that did not answer too, never a Blocker', () => {
    const clock = createTestClock(30_000);
    expect(linkNotice(lostFor(30, UNREACHABLE), clock.now(), false, { host: 'mac', onTryNow: jest.fn() })).toMatchObject({ kind: 'wait' });
  });

  it('locks the content under a refusal, the only Blocker', () => {
    const refused: DisconnectReason = { kind: 'authentication', detail: 'no key' };
    const link = onEnd(UP, refused, 0, 0.5);
    expect(link.kind).toBe('refused');
    const cover = coverOf({
      missing: null, lookup: null,
      attach: { typing: { kind: 'stopped', reason: refused }, step: 'attaching', paintedOnce: true },
      place: { hostName: 'mac', session: 'main' },
    });
    const clock = createTestClock(0);
    const onRow = jest.fn();
    render(
      <NoticeLayer notices={noticesOf(coverNotice({ key: 'cover', cover, onAction: jest.fn() }))} clock={clock}>
        <Pressable onPress={onRow} accessibilityLabel="Row" />
      </NoticeLayer>,
    );
    expect(screen.getByTestId('notice-blocker')).toBeTruthy();
    expect(screen.getByTestId('notice-dimmed')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Row'));
    expect(onRow).not.toHaveBeenCalled();
  });
});
