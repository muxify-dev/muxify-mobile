import { useEffect, useState, type ReactNode } from 'react';
import { PanResponder, StyleSheet, View, type ViewProps, type ColorValue } from 'react-native';

import type { Appearance } from '@/constants/app-theme';
import {
  nextChange, NOTE_STAYS_MS, noticeWords, pickNotice, styleOf, type NoticeAction, type NoticeTiming, type ScreenNotice,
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

/** The dim of locked content: the colour of the screen at about 40%. */
const DIM_OPACITY = 0.6;

export interface NoticeLayerProps extends Omit<ViewProps, 'children'> {
  /** What the sources of the screen have to say; the layer picks one (D10). */
  notices: readonly ScreenNotice[];
  /** The colour that locked content is dimmed to. The palette's background by default. */
  dimColor?: ColorValue;
  /** Content that takes no input whatever the notice says, as the Terminal's while a Session switch runs. A Blocker locks it too. */
  locked?: boolean;
  /** Outside the lock, so it takes touches under a Blocker: the way out, such as the Edge Grip. */
  live?: ReactNode;
  /** How far down the Banner floats: the bar's height when the content runs under the bar. */
  bannerTop?: number;
  clock?: Clock;
  children: ReactNode;
}

/**
 * Picks one Screen Notice (D10), times it with the Clock, and draws it as a
 * Banner that floats at the top, over the content. The one owner of what the
 * content under it can do (ADR 0060, D14): under a Blocker, or when the screen
 * says `locked`, the content is dimmed and takes no touch. The content never
 * moves for a Banner (ADR 0071): it gets no top space, and a new Banner lets
 * touches through for `PASS_THROUGH_MS`. It owns when a Wait began: a Wait is
 * timed from the first render that has its key.
 */
export function NoticeLayer({
  notices, dimColor, locked: lockedByScreen = false, live, bannerTop = 0, clock = systemClock, children, style, ...view
}: NoticeLayerProps) {
  const { palette, appearance } = useSettings();
  const [, setTick] = useState(0);
  const [bannerShown, setBannerShown] = useState(false);
  // When the Banner on screen came; a Banner that changes in place keeps it.
  const [cameAt, setCameAt] = useState<number | null>(null);
  const [starts] = useState(() => new Map<string, number>());
  const now = clock.now();
  const waiting = new Set(notices.flatMap((notice) => (notice.kind === 'wait' ? [notice.key] : [])));
  for (const key of starts.keys()) if (!waiting.has(key)) starts.delete(key);
  for (const key of waiting) if (!starts.has(key)) starts.set(key, now);
  const timing: NoticeTiming = { bannerShown, starts };
  const picked = pickNotice(notices, now, timing);
  // A Banner on screen changes at once, so Try again and Retry answer in the render of the tap.
  if ((picked !== null) !== bannerShown) {
    setBannerShown(picked !== null);
    setCameAt(picked !== null ? now : null);
  }
  const passThroughEnds = cameAt === null ? null : cameAt + PASS_THROUGH_MS;
  const passesThrough = passThroughEnds !== null && now < passThroughEnds;

  useEffect(() => {
    const changes = [nextChange(notices, now, timing), passesThrough ? passThroughEnds : null].filter((at) => at !== null);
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

  const locked = lockedByScreen || picked?.kind === 'blocker';

  return (
    <View {...view} style={[styles.fill, style]}>
      <View style={styles.fill} pointerEvents={locked ? 'none' : 'auto'}>
        {children}
      </View>
      {locked ? (
        <View
          pointerEvents="none"
          testID="notice-dimmed"
          style={[StyleSheet.absoluteFill, { backgroundColor: dimColor ?? palette.background, opacity: DIM_OPACITY }]}
        />
      ) : null}
      {live}
      <View
        style={[styles.top, { top: bannerTop }]}
        testID="notice-top"
        pointerEvents={passesThrough ? 'none' : 'box-none'}>
        <Presence shown={picked !== null}>
          {picked ? <Notice notice={picked} words={noticeWords(picked, now, timing)} appearance={appearance} palette={palette} onSwipe={swipeOf(picked, leave)} /> : null}
        </Presence>
      </View>
    </View>
  );
}

function Notice({ notice, words, appearance, palette, onSwipe }: {
  notice: ScreenNotice; words: ReturnType<typeof noticeWords>; appearance: 'light' | 'dark'; palette: Appearance; onSwipe: (() => void) | null;
}) {
  const { title, body } = words;
  const swipe = useSwipeUp(onSwipe);
  const { leading, tone } = styleOf(notice);
  const actions = actionsOf(notice);
  // The first action is the one asked for, unless a notice marks its own.
  const marked = actions.some((action) => action.prominent !== undefined);
  return (
    <View {...swipe}>
      <Banner
        title={title}
        code={notice.kind === 'blocker' || notice.kind === 'event' ? notice.code : undefined}
        body={body}
        leading={leading === 'spinner' ? { busy: true } : { symbol: leading === 'info' ? 'info.circle.fill' : 'exclamationmark.triangle.fill' }}
        tone={tone}
        actions={actions.map((action, index): BannerAction => ({
          id: action.id,
          label: action.label,
          onPress: action.onPress,
          prominent: action.prominent ?? (marked || index === 0 ? undefined : false),
          disabled: action.disabled === true || (notice.kind === 'blocker' && notice.retrying === true),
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

function actionsOf(notice: ScreenNotice): readonly NoticeAction[] {
  switch (notice.kind) {
    case 'blocker':
      return notice.actions;
    case 'event':
      return notice.close.actions;
    case 'wait':
      return notice.actions ?? [];
    case 'note':
      return [];
  }
}

/** What a swipe up does: closes an Event with a ✕, or sends a Note away. A Blocker and a Wait cannot be swiped (D12). */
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
