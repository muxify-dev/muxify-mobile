import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { requireNativeView } from 'expo';
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { StyleSheet, View, useWindowDimensions, type NativeSyntheticEvent, type ViewInstance, type ViewProps } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import type { PaneSwipe } from '@/hooks/use-pane-swipe';
import { createVelocityTracker } from '@/lib/inertia';
import {
  DEFAULT_GRIP_ACTIONS, DEFAULT_GRIP_QUICK_TILES, fanItems, quickTileItems, type GripActionRuns, type GripActionTitles,
} from '@/lib/grip-actions';
import { panAxis, swipeOf } from '@/lib/pan-axis';
import {
  dragGrip, endGrip, GRIP_BUTTON, GRIP_HOLD_MS, GRIP_SHOW_MS, GRIP_SLOP, gripCentre, gripShown, heldWhenTurnedOff, holdGrip, lightsSlot, moveGrip, returnToFan, WIDE_DRAWER_SCREEN,
  type ActionSlot, type Frame, type GridTile, type GripTouch, type Point, type QuickGrid,
} from '@/navigation/grip';
import { useSettings } from '@/settings/settings-context';
import { systemClock, type Timer } from '@/lib/clock';

import { GripFan } from './grip-fan';
import { GripQuickGrid } from './grip-quick-grid';

const say = speakingAs(deviceLog(), 'screen');

/**
 * What the Grip's native recognizer says about the finger on its square, at a
 * point in the window. `pass` is a tap that went to the view under the Grip.
 * See modules/grip-touch.
 */
type GripTouchEvent = {
  phase: 'down' | 'pass' | 'hold' | 'drag' | 'move' | 'lift' | 'cancel';
  x: number;
  y: number;
};

type GripTouchProps = ViewProps & {
  enabled: boolean;
  holdMs: number;
  slop: number;
  onGripTouch(event: NativeSyntheticEvent<GripTouchEvent>): void;
};

const NativeGripTouch: ComponentType<GripTouchProps> = requireNativeView('GripTouch');

/**
 * The Grip: a round Liquid Glass button at the right edge, in the middle of a
 * phone and three quarters down an iPad. A phone on its side has none. A
 * still hold opens the Fan, and a finger that lights a slot of it and lifts
 * runs that Grip action. The slot straight up hands the finger to the Edge
 * Drawer, and the Quick actions slot hands it to a grid of four tiles that
 * the screen can run too. See navigation/grip.ts.
 *
 * At rest it is a two-tone hairline ring and no glass, so the content under it
 * shows as it is, on the terminal and on a white page. `GRIP_SHOW_MS` after the
 * touch the glass comes in and the button fills with the accent colour, full
 * when the Fan opens, and then it glows while the Fan is open. With no glass
 * API it is the ring and the fill.
 *
 * Its square of 44 points sits over the Surface or the page, and a short tap
 * there goes to them: a link opens. The native recognizer of the square takes
 * the touch on the hold or the drag. A sideways drag that starts there is
 * still the Pane Swipe when the screen passes `swipe`, as on an inactive
 * Pane's layer.
 */
export function EdgeGrip({
  enabled,
  actions,
  titles,
  onDestinations,
  onHeldMove,
  onHeldLift,
  onOpen,
  onFanChange,
  swipe,
}: {
  enabled: boolean;
  /** What this screen runs for each Grip action: undefined for one it cannot, which the Fan draws dimmed. */
  actions: GripActionRuns;
  titles?: GripActionTitles;
  /** The finger lit Destinations at this point on screen: the Edge Drawer opens under it. */
  onDestinations: (at: Point) => void;
  /** A move of the finger the drawer holds. 'fan' when it went down past the drawer, which closed: the Fan opens again. */
  onHeldMove: (to: Point) => 'drawer' | 'fan';
  onHeldLift: (to: Point) => void;
  /** VoiceOver's activate: the drawer opens with no finger held, at the button's centre. */
  onOpen: (at: Point) => void;
  /** The Fan opened or closed, so the screen can hold input while it is open. */
  onFanChange?: (open: boolean) => void;
  /** The Terminal Screen's Pane Swipe, with the width a Pane slides across. */
  swipe?: { swipe: PaneSwipe; width: number };
}) {
  const { appearance, palette, settings } = useSettings();
  const { width: screenWidth, height: screen } = useWindowDimensions();
  /** Where the screen's area is, which the button is placed in. */
  const [area, setArea] = useState<{ top: number; bottom: number } | null>(null);
  const areaView = useRef<ViewInstance>(null);
  const touch = useRef<GripTouch | null>(null);
  const timer = useRef<Timer | null>(null);
  const sideways = useRef(createVelocityTracker());
  /** While the Fan is open: the slot the finger lights. */
  const [fan, setFan] = useState<{ lit: ActionSlot | null } | null>(null);
  /** While the Quick actions grid is open: where it is, and the tile the finger is on. */
  const [grid, setGrid] = useState<{ frame: Frame; tile: GridTile | null } | null>(null);
  /** From `GRIP_SHOW_MS` into a touch until it ends, which brings the glass in. */
  const [touching, setTouching] = useState(false);
  /** How full of colour the button is: 0 at rest, 1 when the Fan opens. */
  const tint = useSharedValue(0);
  /** The glow round the button while the Fan is open. */
  const glow = useSharedValue(0);
  const tinted = useAnimatedStyle(() => ({
    opacity: tint.get() * 0.95,
    transform: [{ scale: tint.get() }],
  }));
  const glowing = useAnimatedStyle(() => ({
    opacity: glow.get(),
    transform: [{ scale: 1 + glow.get() * 0.35 }],
  }));

  const tiles = settings.gripQuickTiles ?? DEFAULT_GRIP_QUICK_TILES;
  const items = fanItems(settings.gripActions ?? DEFAULT_GRIP_ACTIONS, actions, titles, tiles);
  const tileItems = quickTileItems(tiles, actions, titles);
  const fanOpen = fan !== null || grid !== null;
  useEffect(() => {
    onFanChange?.(fanOpen);
  }, [fanOpen, onFanChange]);

  const stopTimer = () => {
    systemClock.cancel(timer.current);
    timer.current = null;
  };
  const clearTint = () => {
    cancelAnimation(tint);
    tint.set(withTiming(0, { duration: 150 }));
    glow.set(withTiming(0, { duration: 150 }));
  };
  /** The button back at rest, the Fan closed. */
  const rest = () => {
    stopTimer();
    setTouching(false);
    setFan(null);
    setGrid(null);
    clearTint();
  };
  useEffect(() => stopTimer, []);
  /** The Fan open round the button, from the hold or from a finger back from the drawer. */
  const openFan = () => {
    setTouching(true);
    setFan({ lit: null });
    cancelAnimation(tint);
    tint.set(withTiming(1, { duration: 120 }));
    glow.set(withTiming(1, { duration: 120 }));
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    say('the Fan opened');
  };
  // A Grip turned off mid-touch, as by a Selection or a sheet, lets the touch go and closes the Fan.
  const [wasEnabled, setWasEnabled] = useState(enabled);
  if (wasEnabled !== enabled) {
    setWasEnabled(enabled);
    if (!enabled) {
      setTouching(false);
      setFan(null);
      setGrid(null);
    }
  }
  const liftHeld = useRef(onHeldLift);
  useEffect(() => { liftHeld.current = onHeldLift; }, [onHeldLift]);
  useEffect(() => {
    if (enabled) return;
    stopTimer();
    // The finger that holds the Edge Drawer open lifts into a Grip that is off: the drawer must still let go.
    const heldAt = heldWhenTurnedOff(touch.current);
    touch.current = null;
    if (heldAt) liftHeld.current(heldAt);
    cancelAnimation(tint);
    tint.set(0);
    glow.set(0);
  }, [enabled, tint, glow]);

  const dragOf = (from: Point, to: Point) => ({
    dx: to.x - from.x,
    dy: to.y - from.y,
  });

  const run = (slot: ActionSlot) => {
    const item = items[slot];
    if (!item || item.id === 'destinations' || item.id === 'quick-actions') return;
    say(`the Fan ran ${item.id}`);
    actions[item.id]?.();
  };
  const runnable = (slot: ActionSlot) => {
    const item = items[slot];
    return item !== null && !item.dimmed;
  };
  const runTile = (tile: GridTile) => {
    const item = tileItems[tile];
    if (!item) return;
    say(`the Quick actions ran ${item.id}`);
    actions[item.id]?.();
  };
  const tileRunnable = (tile: GridTile) => {
    const item = tileItems[tile];
    return item !== null && !item.dimmed;
  };

  const end = (to: Point, lifted: boolean) => {
    rest();
    const was = touch.current;
    touch.current = null;
    if (!was) return;
    if (was.phase === 'fan' || was.phase === 'grid') say(`the Grip lifted in the ${was.phase}`);
    const result = endGrip(was, lifted, runnable, tileRunnable);
    switch (result.kind) {
      case 'run':
        run(result.slot);
        return;
      case 'held':
        // A touch the system took is a lift where it opened: the drawer closes with no pick.
        onHeldLift(lifted ? to : result.at);
        return;
      case 'drag': {
        if (!swipe) return;
        const { dx, dy } = dragOf(result.from, to);
        const direction =
          lifted && panAxis(dx, dy) === 'horizontal' ? swipeOf(dx, swipe.width, sideways.current.velocity(systemClock.now())) : null;
        if (direction) {
          swipe.swipe.swipe(direction);
        } else {
          swipe.swipe.cancel();
          // A press near the right edge that became the Grip's drag: the
          // Pane under it got no long press.
          say(`the Grip drag ended with no swipe${lifted ? '' : ', taken away'}`);
        }
        return;
      }
      case 'tile':
        runTile(result.tile);
        return;
      case 'nothing':
        // A hold on the Grip that ran nothing: a long press meant for the
        // Pane under it would end here.
        say(`the Grip ${was.phase === 'waiting' ? 'press' : `hold in the ${was.phase}`} ended with nothing run${lifted ? '' : ', taken away'}`);
        return;
    }
  };

  if (!gripShown({ width: screenWidth, height: screen })) return null;
  const centre = area ? gripCentre(area, screen, screenWidth >= WIDE_DRAWER_SCREEN) : null;
  const top = area && centre !== null ? centre - area.top - GRIP_BUTTON.target / 2 : null;
  const buttonCentre = centre === null ? null : { x: screenWidth - GRIP_BUTTON.inset, y: centre };
  const quickSlot = items.findIndex((item) => item?.id === 'quick-actions' && !item.dimmed);
  /** Where the Quick actions slot is, and the area its grid stays inside. Null when there is no slot, or the screen runs no tile. */
  const quick: QuickGrid | null = quickSlot < 1 || !area ? null : {
    slot: quickSlot as ActionSlot,
    bounds: { left: 8, right: screenWidth - 8, top: area.top + 8, bottom: area.bottom - 8 },
  };
  /** The finger moved: the Fan, the grid and the drawer follow it, and a drag is the Pane Swipe. */
  const move = (to: Point) => {
    const was = touch.current;
    if (!was) return;
    if (was.phase === 'held') {
      if (onHeldMove(to) === 'fan') {
        touch.current = returnToFan(was);
        openFan();
      }
      return;
    }
    if (was.phase === 'fan' || was.phase === 'grid') {
      const next = moveGrip(was, to, quick);
      touch.current = next;
      if (lightsSlot(was, next)) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      if (next.phase === 'held') {
        // The finger leaves the Fan for the drawer: the button is at rest again.
        rest();
        onDestinations(next.at);
      } else if (next.phase === 'grid') {
        // The finger leaves the Fan for the grid: the button is at rest again.
        if (was.phase === 'fan') rest();
        if (next !== was) setGrid({ frame: next.frame, tile: next.tile });
        if (was.phase === 'fan') say(`the Quick actions grid is at ${[next.frame.left, next.frame.top, next.frame.right, next.frame.bottom].map(Math.round)}`);
      } else if (was.phase === 'grid') {
        // Back at the dead centre: the Fan opens again with nothing lit.
        openFan();
        setGrid(null);
      } else if (next.phase === 'fan' && next.lit !== was.lit) {
        setFan({ lit: next.lit });
      }
      return;
    }
    if (was.phase !== 'dragging') return;
    sideways.current.add(to.x, systemClock.now());
    const { dx, dy } = dragOf(was.from, to);
    if (swipe && panAxis(dx, dy) === 'horizontal') swipe.swipe.drag(dx, swipe.width, true);
  };

  const onTouch = (phase: GripTouchEvent['phase'], at: Point, centreOfButton: Point) => {
    switch (phase) {
      case 'down':
        rest();
        touch.current = { phase: 'waiting', from: at };
        sideways.current.clear();
        sideways.current.add(at.x, systemClock.now());
        // Nothing shows until a tap would have lifted: then the fill runs up to the hold.
        timer.current = systemClock.after(GRIP_SHOW_MS, () => {
          timer.current = null;
          if (touch.current?.phase !== 'waiting') return;
          setTouching(true);
          tint.set(withTiming(1, { duration: GRIP_HOLD_MS - GRIP_SHOW_MS }));
        });
        return;
      case 'pass':
        // A tap, which went to the view under the Grip.
        if (!touch.current) return;
        touch.current = null;
        rest();
        say('the Grip passed a tap through');
        return;
      case 'hold':
        if (touch.current?.phase !== 'waiting') return;
        stopTimer();
        touch.current = holdGrip(touch.current, centreOfButton);
        openFan();
        return;
      case 'drag':
        if (touch.current?.phase !== 'waiting') return;
        touch.current = dragGrip(touch.current);
        rest();
        move(at);
        return;
      case 'move':
        move(at);
        return;
      case 'lift':
        end(at, true);
        return;
      case 'cancel':
        end(at, false);
        return;
    }
  };

  // A tile is its own custom action, named apart from the Fan's own so one Grip action can be both.
  const voiceOverActions = [
    ...items.flatMap((item) =>
      item && item.id !== 'destinations' && item.id !== 'quick-actions' && !item.dimmed ? [{ name: item.id, label: item.title }] : []),
    ...(quick ? tileItems.flatMap((item) => item && !item.dimmed ? [{ name: `quick:${item.id}`, label: `Quick action, ${item.title}` }] : []) : []),
  ];
  return (
    <View
      ref={areaView}
      style={StyleSheet.absoluteFill}
      pointerEvents="box-none"
      onLayout={() => areaView.current?.measureInWindow((_, y, __, height) => setArea({ top: y, bottom: y + height }))}
    >
      {(fan || grid) && area && centre !== null ? (
        <>
          {/* The finger that opened the Fan is the Grip's. A second touch is not for what is under the Fan or the grid. */}
          <View style={StyleSheet.absoluteFill} onStartShouldSetResponder={() => true} />
          {fan ? <GripFan top={centre - area.top} items={items} lit={fan.lit} /> : null}
          {grid ? <GripQuickGrid frame={grid.frame} top={area.top} items={tileItems} lit={grid.tile} /> : null}
        </>
      ) : null}
      {top === null || buttonCentre === null ? null : (
        <View
          style={[styles.target, { top, opacity: enabled ? 1 : 0.4 }]}
          accessible
          accessibilityRole="button"
          accessibilityLabel="Grip actions"
          accessibilityHint="Opens the Edge Drawer. The actions rotor has the other Grip actions."
          accessibilityState={{ disabled: !enabled }}
          accessibilityActions={enabled ? voiceOverActions : undefined}
          onAccessibilityAction={({ nativeEvent }) => {
            const { actionName } = nativeEvent;
            const tile = tileItems.find((each) => each && `quick:${each.id}` === actionName);
            if (tile) {
              if (!tile.dimmed) actions[tile.id]?.();
              return;
            }
            const item = items.find((each) => each?.id === actionName);
            if (item && item.id !== 'destinations' && item.id !== 'quick-actions' && !item.dimmed) actions[item.id]?.();
          }}
          onAccessibilityTap={enabled ? () => onOpen(buttonCentre) : undefined}
          // The square under it takes no touch: the native one passes a short tap to the view under the Grip.
          pointerEvents="box-none"
        >
          <NativeGripTouch
            style={StyleSheet.absoluteFill}
            enabled={enabled}
            holdMs={GRIP_HOLD_MS}
            slop={GRIP_SLOP}
            onGripTouch={({ nativeEvent: { phase, x, y } }) => onTouch(phase, { x, y }, buttonCentre)}
          />
          <View pointerEvents="none" style={styles.button}>
            <Animated.View
              style={[
                styles.circle,
                styles.glow,
                {
                  backgroundColor: palette.controlAccent,
                  shadowColor: palette.controlAccent,
                },
                glowing,
              ]}
            />
            {/* Not interactive glass: its own touch handling could take the touch from the hold. */}
            {isGlassEffectAPIAvailable() ? (
              <GlassView
                style={styles.circle}
                glassEffectStyle={{ style: touching ? 'clear' : 'none', animate: true }}
                colorScheme={appearance}
              />
            ) : null}
            <Animated.View style={[styles.circle, { backgroundColor: palette.controlAccent }, tinted]} />
            <View style={[styles.circle, styles.darkRing]} />
            <View style={[styles.circle, styles.lightRing]} />
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  target: {
    position: 'absolute',
    right: 0,
    width: GRIP_BUTTON.target,
    height: GRIP_BUTTON.target,
    alignItems: 'center',
    justifyContent: 'center',
  },
  button: { width: GRIP_BUTTON.drawn, height: GRIP_BUTTON.drawn },
  circle: {
    ...StyleSheet.absoluteFill,
    borderRadius: GRIP_BUTTON.drawn / 2,
    overflow: 'hidden',
  },
  glow: {
    overflow: 'visible',
    shadowOpacity: 1,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
  },
  // Two hairlines, a light one inside a dark one, so the ring shows on the dark terminal and on a white page.
  darkRing: {
    borderWidth: 1,
    borderColor: 'rgba(0, 0, 0, 0.28)',
  },
  lightRing: {
    margin: 1,
    borderRadius: GRIP_BUTTON.drawn / 2 - 1,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.7)',
  },
});
