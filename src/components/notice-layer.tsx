import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { PanResponder, StyleSheet, View, type ViewProps } from 'react-native';

import type { Appearance } from '@/constants/app-theme';
import {
  nextChange, NOTE_STAYS_MS, noticeWords, pickNotice, type NoticeAction, type ScreenNotice,
} from '@/domain/screen-notice';
import { systemClock, type Clock, type Timer } from '@/lib/clock';

import { Banner, type BannerAction } from './banner';
import { Presence } from './presence';

/** The gap between the Header and the Banner, so a list under the Banner starts this far below it. */
const GAP = 8;

/** How far up a swipe goes to close a Banner. */
const SWIPE_UP_PX = 24;

/** The dim of a Blocker over the content: the colour of the screen at about 40%. */
const DIM_OPACITY = 0.6;

const InsetContext = createContext(0);

/** The Banner's height with its gap, or 0 while there is none. A list passes it as a top space. */
export function useNoticeInset(): number {
  return useContext(InsetContext);
}

export interface NoticeLayerProps extends Omit<ViewProps, 'children'> {
  /** What the sources of the screen have to say; the layer picks one (D10). */
  notices: readonly ScreenNotice[];
  palette: Appearance;
  /** The Theme's appearance, not the phone's. */
  appearance: 'light' | 'dark';
  /** The colour that a Blocker dims the content to. The palette's background by default. */
  dimColor?: string;
  /** Outside the lock, so it takes touches under a Blocker: the way out, such as the Edge Grip. */
  live?: ReactNode;
  clock?: Clock;
  /** The content, or a function of the Banner's inset for a content that sets its own top space. */
  children: ReactNode | ((inset: number) => ReactNode);
}

/**
 * Picks one Screen Notice (D10), times it with the Clock, and draws it as a
 * Banner at the top. The one owner of what the content under it can do
 * (ADR 0060, D14): under a Blocker the content is dimmed and takes no touch.
 * A list gets the Banner's height as top space through `useNoticeInset`.
 */
export function NoticeLayer({
  notices, palette, appearance, dimColor, live, clock = systemClock, children, style, ...view
}: NoticeLayerProps) {
  const [, setTick] = useState(0);
  const [bannerShown, setBannerShown] = useState(false);
  const now = clock.now();
  const picked = pickNotice(notices, now, bannerShown);
  // A Banner on screen changes at once, so Try again and Retry answer in the render of the tap.
  if ((picked !== null) !== bannerShown) setBannerShown(picked !== null);

  const gone = useRef(new Set<string>());
  useEffect(() => {
    const at = nextChange(notices, now, bannerShown);
    if (at === null) return;
    const timer: Timer = clock.after(at - now, () => setTick((tick) => tick + 1));
    return () => clock.cancel(timer);
  }, [notices, now, bannerShown, clock]);

  // A Note tells its source when it has run out, so the source forgets it.
  useEffect(() => {
    for (const notice of notices) {
      if (notice.kind !== 'note') continue;
      if (notice !== picked && now - notice.at >= NOTE_STAYS_MS && !gone.current.has(notice.key)) {
        gone.current.add(notice.key);
        notice.onGone();
      }
    }
  });

  // The last height that was measured, kept while there is no Banner, so a list moves once when the next one shows.
  const [height, setHeight] = useState(0);
  const inset = picked === null ? 0 : height + GAP;
  const locked = picked?.kind === 'blocker';

  return (
    <View {...view} style={[styles.fill, style]}>
      <InsetContext.Provider value={inset}>
        <View style={styles.fill} pointerEvents={locked ? 'none' : 'auto'}>
          {typeof children === 'function' ? children(inset) : children}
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
          {picked ? <Notice notice={picked} now={now} appearance={appearance} palette={palette} /> : null}
        </Presence>
      </View>
    </View>
  );
}

function Notice({ notice, now, appearance, palette }: {
  notice: ScreenNotice; now: number; appearance: 'light' | 'dark'; palette: Appearance;
}) {
  const { title, body } = noticeWords(notice, now);
  const swipe = useSwipeUp(swipeOf(notice));
  const busy = notice.kind === 'wait' || (notice.kind === 'blocker' && notice.retrying === true);
  const actions = actionsOf(notice);
  return (
    <View {...swipe}>
      <Banner
        title={title}
        code={notice.kind === 'blocker' || notice.kind === 'event' ? notice.code : undefined}
        body={body}
        leading={busy ? { busy: true } : { symbol: notice.kind === 'note' ? 'info.circle.fill' : 'exclamationmark.triangle.fill' }}
        tone={notice.kind === 'blocker' || notice.kind === 'event' ? 'warning' : 'neutral'}
        actions={actions.map((action, index): BannerAction => ({
          id: action.id,
          label: action.label,
          onPress: action.onPress,
          prominent: action.prominent ?? (index === 0 ? undefined : false),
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
function swipeOf(notice: ScreenNotice): (() => void) | null {
  if (notice.kind === 'note') return notice.onGone;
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
