import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Text } from 'react-native';

import { CHROME } from '@/constants/app-theme';
import { NoticeLayer, PASS_THROUGH_MS } from '@/components/notice-layer';
import { createTestClock } from '@/lib/test-clock';

import { TargetGone, useRaisedNotices, type Raise } from './use-raised-notices';

jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));
jest.mock('@/settings/settings-context', () => ({
  useSettings: () => ({ palette: mockPalette, appearance: 'dark' }),
}));

const mockPalette = CHROME;
const clock = createTestClock(1_000);
let raise: Raise;

function Screen() {
  const raised = useRaisedNotices('test', clock);
  useEffect(() => { raise = raised.raise; });
  return <NoticeLayer notices={raised.notices} clock={clock}><Text>Content</Text></NoticeLayer>;
}

/** The Banner fades out for 200 ms before it leaves the tree. */
const fadeOut = () => act(() => { jest.advanceTimersByTime(300); });

/** A press on the Banner, once its pass-through has ended (ADR 0071). */
async function pressOnBanner(label: string) {
  await act(() => clock.advance(PASS_THROUGH_MS));
  await fireEvent.press(screen.getByLabelText(label));
}

beforeEach(async () => {
  jest.useFakeTimers();
  await render(<Screen />);
});
afterEach(() => jest.useRealTimers());

describe('the Events and Notes that an action raises', () => {
  it('shows a Note for 4 s, then takes it away', async () => {
    await act(() => raise.tell('Log copied'));
    expect(screen.getByText('Log copied')).toBeTruthy();
    await act(() => clock.advance(3_999));
    expect(screen.getByText('Log copied')).toBeTruthy();
    await act(() => clock.advance(1));
    await fadeOut();
    expect(screen.queryByText('Log copied')).toBeNull();
  });

  it('offers a way back from a done thing one time', async () => {
    const undo = jest.fn();
    await act(() => raise.offer('Closed 3 Tabs', { label: 'Undo', onPress: undo }));
    await act(() => clock.advance(60_000));
    await pressOnBanner('Undo');
    await fadeOut();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Closed 3 Tabs')).toBeNull();
  });

  it('keeps an Event on screen however long it takes, until the user closes it', async () => {
    await act(() => raise.fail({ title: 'Could not paste', reason: 'No Pane.' }));
    await act(() => clock.advance(60_000));
    expect(screen.getByText('Could not paste')).toBeTruthy();
    expect(screen.getByText('No Pane.')).toBeTruthy();
    await pressOnBanner('Close');
    await fadeOut();
    expect(screen.queryByText('Could not paste')).toBeNull();
  });

  it('closes the Event on Try again, and runs the action again', async () => {
    const tryAgain = jest.fn();
    await act(() => raise.fail({ title: 'Could not paste', tryAgain }));
    await pressOnBanner('Try again');
    expect(tryAgain).toHaveBeenCalledTimes(1);
    await fadeOut();
    expect(screen.queryByText('Could not paste')).toBeNull();
  });

  it('shows the Event of a second failure after Try again fails again', async () => {
    let attempts = 0;
    const tryAgain = () => { attempts += 1; raise.fail({ title: `Could not paste (${attempts + 1})`, tryAgain }); };
    await act(() => raise.fail({ title: 'Could not paste (1)', tryAgain }));
    await pressOnBanner('Try again');
    expect(screen.getByText('Could not paste (2)')).toBeTruthy();
  });

  it('closes the Event on its other action too', async () => {
    const open = jest.fn();
    await act(() => raise.fail({ title: 'Reopen may have happened', also: { label: 'Open Topic', onPress: open } }));
    await pressOnBanner('Open Topic');
    expect(open).toHaveBeenCalledTimes(1);
    await fadeOut();
    expect(screen.queryByText('Reopen may have happened')).toBeNull();
  });

  it('shows a second Note for its own 4 s', async () => {
    await act(() => raise.tell('Log copied'));
    await act(() => clock.advance(3_000));
    await act(() => raise.tell('Log copied again'));
    await act(() => clock.advance(3_000));
    expect(screen.getByText('Log copied again')).toBeTruthy();
    await act(() => clock.advance(1_000));
    await fadeOut();
    expect(screen.queryByText('Log copied again')).toBeNull();
  });

  it('runs an attempt again on Try again, and shows nothing once it goes through', async () => {
    const work = jest.fn<Promise<void>, []>().mockRejectedValueOnce(new Error('Broken pipe')).mockResolvedValueOnce();
    await act(() => raise.attempt(work, (error) => ({ title: 'Could not disconnect', reason: (error as Error).message })));
    expect(screen.getByText('Broken pipe')).toBeTruthy();
    await pressOnBanner('Try again');
    await act(async () => {});
    expect(work).toHaveBeenCalledTimes(2);
    await fadeOut();
    expect(screen.queryByText('Could not disconnect')).toBeNull();
  });

  it('gives an attempt whose target is gone no Try again', async () => {
    await act(() => raise.attempt(async () => { throw new TargetGone('The Pane is gone.'); }, () => ({ title: 'Could not split the Pane' })));
    expect(screen.getByText('Could not split the Pane')).toBeTruthy();
    expect(screen.queryByLabelText('Try again')).toBeNull();
  });

  it('closes the Event when the source clears it', async () => {
    await act(() => raise.fail({ title: 'Could not save settings' }));
    await act(() => raise.clear());
    await fadeOut();
    expect(screen.queryByText('Could not save settings')).toBeNull();
  });
});
