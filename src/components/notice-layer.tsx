import { useEffect, useState, type ReactNode } from 'react';
import { PanResponder, StyleSheet, View, type ViewProps } from 'react-native';

import type { Appearance } from '@/constants/app-theme';
import {
  nextChange, NOTE_STAYS_MS, noticeWords, pickNotice, styleOf, type NoticeAction, type NoticeTiming, type ScreenNotice,
} from '@/domain/screen-notice';
import { systemClock, type Clock, type Timer } from '@/lib/clock';
import { useSettings } from '@/settings/settings-context';

import { Banner, type BannerAction } from './banner';
import { InsetContext } from './notice-inset';
import { Presence } from './presence';

/** The gap between the Header and the Banner, so a list under the Banner starts this far below it. */
const GAP = 8;

/** How far up a swipe goes to close a Banner. */
const SWIPE_UP_PX = 24;

/** The dim of locked content: the colour of the screen at about 40%. */
const DIM_OPACITY = 0.6;

export interface NoticeLayerProps extends Omit<ViewProps, 'children'> {
  /** What the sources of the screen have to say; the layer picks one (D10). */
  notices: readonly ScreenNotice[];
  /** The colour that locked content is dimmed to. The palette's background by default. */
  dimColor?: string;
  /** Content that takes no input whatever the notice says, as the Terminal's while a Session switch runs. A Blocker locks it too. */
  locked?: boolean;
  /** Outside the lock, so it takes touches under a Blocker: the way out, such as the Edge Grip. */
  live?: ReactNode;
  clock?: Clock;
  children: ReactNode;
}

/**
 * Picks one Screen Notice (D10), times it with the Clock, and draws it as a
 * Banner at the top. The one owner of what the content under it can do
 * (ADR 0060, D14): under a Blocker, or when the screen says `locked`, the
 * content is dimmed and takes no touch. A list gets the Banner's height as top
 * space through `useNoticeInset`. It owns when a Wait began: a Wait is timed
 * from the first render that has its key.
 */
export function NoticeLayer({
  notices, dimColor, locked: lockedByScreen = false, live, clock = systemClock, children, style, ...view
}: NoticeLayerProps) {
  const { palette, appearance } = useSettings();
  const [, setTick] = useState(0);
  const [bannerShown, setBannerShown] = useState(false);
  const [starts] = useState(() => new Map<string, number>());
  const now = clock.now();
  const waiting = new Set(notices.flatMap((notice) => (notice.kind === 'wait' ? [notice.key] : [])));
  for (const key of starts.keys()) if (!waiting.has(key)) starts.delete(key);
  for (const key of waiting) if (!starts.has(key)) starts.set(key, now);
  const timing: NoticeTiming = { bannerShown, starts };
  const picked = pickNotice(notices, now, timing);
  // A Banner on screen changes at once, so Try again and Retry answer in the render of the tap.
  if ((picked !== null) !== bannerShown) setBannerShown(picked !== null);

  useEffect(() => {
    const at = nextChange(notices, now, timing);
    if (at === null) return;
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

  // The last height that was measured, kept while there is no Banner, so a list moves once when the next one shows.
  const [height, setHeight] = useState(0);
  const inset = picked === null ? 0 : height + GAP;
  const locked = lockedByScreen || picked?.kind === 'blocker';

  return (
    <View {...view} style={[styles.fill, style]}>
      <InsetContext.Provider value={inset}>
        <View style={styles.fill} pointerEvents={locked ? 'none' : 'auto'}>
          {children}
        </View>
      </InsetContext.Provider>
      {locked ? (
        <View
          pointerEvents="none"
          testID="notice-dimmed"
          style={[StyleSheet.absoluteFill, { backgroundColor: dimColor ?? palette.background, opacity: DIM_OPACITY }]}
        />
      ) : null}
      {live}
      <View
        style={styles.top}
        testID="notice-top"
        pointerEvents="box-none"
        onLayout={({ nativeEvent }) => {
          if (nativeEvent.layout.height > 0) setHeight(nativeEvent.layout.height);
        }}>
        <Presence shown={picked !== null}>
          {picked ? <Notice notice={picked} now={now} appearance={appearance} palette={palette} onSwipe={swipeOf(picked, leave)} /> : null}
        </Presence>
      </View>
    </View>
  );
}

function Notice({ notice, now, appearance, palette, onSwipe }: {
  notice: ScreenNotice; now: number; appearance: 'light' | 'dark'; palette: Appearance; onSwipe: (() => void) | null;
}) {
  const { title, body } = noticeWords(notice, now);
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
