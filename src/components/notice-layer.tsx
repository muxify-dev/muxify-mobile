import { useEffect, useState, type ReactNode } from 'react';
import { PanResponder, StyleSheet, View, type ViewProps } from 'react-native';

import type { Appearance } from '@/constants/app-theme';
import {
  nextChange, NOTE_STAYS_MS, pickNotice, type ScreenNotice,
} from '@/domain/screen-notice';
import { systemClock, type Clock, type Timer } from '@/lib/clock';
import { useSettings } from '@/settings/settings-context';

import { Banner, type BannerAction } from './banner';
import { Presence } from './presence';

/**
 * How long a new Banner lets touches through (ADR 0071). The content does not
 * move, so a finger that was on its way to a row when the Banner came still
 * gets that row.
 */
export const PASS_THROUGH_MS = 500;

/** How far up a swipe goes to close a Banner. */
const SWIPE_UP_PX = 24;

export interface NoticeLayerProps extends Omit<ViewProps, 'children'> {
  /** What the sources of the screen have to say; the layer picks one (D10). */
  notices: readonly ScreenNotice[];
  /** How far down the Banner floats: the bar's height when the content runs under the bar. */
  bannerTop?: number;
  clock?: Clock;
  children: ReactNode;
}

/**
 * Picks one Screen Notice (D10), times it with the Clock, and draws it as a
 * Banner over the content. The content keeps its place and still takes
 * touches. A new Banner lets touches through for PASS_THROUGH_MS.
 */
export function NoticeLayer({
  notices, bannerTop = 0, clock = systemClock, children, style, ...view
}: NoticeLayerProps) {
  const { palette, appearance } = useSettings();
  const [, setTick] = useState(0);
  const [bannerShown, setBannerShown] = useState(false);
  // When the Banner on screen came; a Banner that changes in place keeps it.
  const [cameAt, setCameAt] = useState<number | null>(null);
  const now = clock.now();
  const picked = pickNotice(notices, now);
  // A Banner on screen changes at once, so Try again and Retry answer in the render of the tap.
  if ((picked !== null) !== bannerShown) {
    setBannerShown(picked !== null);
    setCameAt(picked !== null ? now : null);
  }
  const passThroughEnds = cameAt === null ? null : cameAt + PASS_THROUGH_MS;
  const passesThrough = passThroughEnds !== null && now < passThroughEnds;

  useEffect(() => {
    const changes = [nextChange(notices, now), passesThrough ? passThroughEnds : null].filter((at) => at !== null);
    if (changes.length === 0) return;
    const at = Math.min(...changes);
    const timer: Timer = clock.after(at - now, () => setTick((tick) => tick + 1));
    return () => clock.cancel(timer);
  });

  // A Note tells its source once, when it has run out or a swipe sends it away, so the source forgets it.
  const [gone] = useState(() => new Set<string>());
  const leave = (note: Extract<ScreenNotice, { kind: 'note' }>) => {
    if (gone.has(note.key)) return;
    gone.add(note.key);
    note.onGone();
  };
  useEffect(() => {
    const noteKeys = new Set(notices.flatMap((notice) => (notice.kind === 'note' ? [notice.key] : [])));
    for (const key of gone) if (!noteKeys.has(key)) gone.delete(key);
    for (const notice of notices) {
      if (notice.kind === 'note' && notice !== picked && now - notice.at >= NOTE_STAYS_MS) leave(notice);
    }
  });

  return (
    <View {...view} style={[styles.fill, style]}>
      <View style={styles.fill}>{children}</View>
      <View
        style={[styles.top, { top: bannerTop }]}
        testID="notice-top"
        pointerEvents={passesThrough ? 'none' : 'box-none'}>
        <Presence shown={picked !== null}>
          {picked ? <Notice notice={picked} appearance={appearance} palette={palette} onSwipe={swipeOf(picked, leave)} /> : null}
        </Presence>
      </View>
    </View>
  );
}

function Notice({ notice, appearance, palette, onSwipe }: {
  notice: ScreenNotice; appearance: 'light' | 'dark'; palette: Appearance; onSwipe: (() => void) | null;
}) {
  const { title } = notice;
  const body = notice.kind === 'event' ? notice.reason : undefined;
  const swipe = useSwipeUp(onSwipe);
  const warning = notice.kind === 'event' && !notice.done;
  const actions = notice.kind === 'event' ? notice.close.actions : [];
  // The first action is the one asked for, unless a notice marks its own.
  const marked = actions.some((action) => action.prominent !== undefined);
  return (
    <View {...swipe}>
      <Banner
        title={title}
        code={notice.kind === 'event' ? notice.code : undefined}
        body={body}
        leading={{ symbol: warning ? 'exclamationmark.triangle.fill' : 'info.circle.fill' }}
        tone={warning ? 'warning' : 'neutral'}
        actions={actions.map((action, index): BannerAction => ({
          id: action.id,
          label: action.label,
          onPress: action.onPress,
          prominent: action.prominent ?? (marked || index === 0 ? undefined : false),
          disabled: action.disabled === true,
          testID: action.testID,
        }))}
        onClose={notice.kind === 'event' && notice.close.by === 'x' ? notice.close.onClose : undefined}
        appearance={appearance}
        palette={palette}
        accessibilityLabel={body === undefined ? title : `${title}. ${body}`}
        testID={`notice-${notice.kind}`}
      />
    </View>
  );
}

function swipeOf(notice: ScreenNotice, leave: (note: Extract<ScreenNotice, { kind: 'note' }>) => void): (() => void) | null {
  if (notice.kind === 'note') return () => leave(notice);
  if (notice.kind === 'event' && notice.close.by === 'x') return notice.close.onClose;
  return null;
}

/** The responder props of a swipe up that calls `onSwipe`, or of none while it is null. */
function useSwipeUp(onSwipe: (() => void) | null) {
  const [swipe] = useState(() => new Swipe());
  useEffect(() => {
    swipe.set(onSwipe);
  }, [swipe, onSwipe]);
  return swipe.pan.panHandlers;
}

/** A swipe up whose action the Banner can change under it without a new responder. */
class Swipe {
  private onSwipe: (() => void) | null = null;
  set(onSwipe: (() => void) | null) {
    this.onSwipe = onSwipe;
  }
  readonly pan = PanResponder.create({
    onMoveShouldSetPanResponder: (_event, { dx, dy }) => this.onSwipe !== null && dy < -8 && Math.abs(dy) > Math.abs(dx),
    onPanResponderRelease: (_event, { dy }) => {
      if (dy < -SWIPE_UP_PX) this.onSwipe?.();
    },
  });
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  top: {
    position: 'absolute',
    top: 0,
    left: 8,
    right: 8,
  },
});
