import { MaskedView } from '@expo/ui/community/masked-view';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  View,
  type GestureResponderEvent,
} from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import type { SFSymbol } from 'sf-symbols-typescript';

import { QuickActionKey, type QuickActionTile } from './quick-action-key';
import type { QuickAction, QuickActionKey as QuickActionModifier } from '@/lib/quick-actions';
import {
  ARROW_KEYS,
  COMMAND_KEY,
  LEFT_KEYS,
  PAIR_KEYS,
  type ModifierKey,
  type NamedKey,
  type PairKey,
} from '@/constants/row-keys';
import {
  REPEAT_DELAY,
  REPEAT_INTERVAL,
  stickDirection,
  type ArrowDirection,
} from '@/lib/arrow-stick';
import type { Modifier, Modifiers } from '@/lib/modifier-keys';
import { systemClock, type Timer } from '@/lib/clock';

export interface KeyRowProps {
  /** Which modifiers are armed, so the row can show them held down. */
  armed: Modifiers;
  quickActions: Record<QuickActionModifier, readonly (QuickActionTile | null)[]>;
  onQuickAction: (id: QuickAction) => void;
  /** A modifier tapped: on if it was off, off if it was on. */
  onArm: (modifier: Modifier) => void;
  /** Escape, tab or an arrow, once for each repeat of a held arrow. */
  onKey: (key: NamedKey) => void;
  /** One symbol of a pair: the main one on a tap, the alternate one on a drag down. */
  onSymbol: (symbol: string) => void;
  /** Undefined while the trial setting hides the Panes picker: the key is gone. */
  onPanes?: () => void;
  /** Opens the Composer and listens there. Undefined when there is no Pane to write to. */
  onDictate?: () => void;
  onKeyboard: () => void;
  /** Which way the Keyboard button points. */
  keyboardVisible: boolean;
  /** Not connected, or the Composer has the keyboard: no key can reach a Pane. */
  keysDisabled: boolean;
  panesDisabled: boolean;
  /**
   * What lies under the row down to the screen's edge: the docked keyboard,
   * or the home indicator. The strip's colour fills it, so that it shows in
   * the keyboard's rounded corners rather than the Surface.
   */
  below: number;
}

type KeyRowColors = Record<
  'background' | 'rowSurface' | 'separator' | 'toolbarTint' | 'controlAccent' | 'secondaryLabel',
  string
>;

/**
 * The system keyboard's own colours, measured on iOS 27, so that the strip
 * reads as the keyboard's top row. They follow the system's light or dark
 * appearance, as the keyboard does, and not the Theme.
 */
const KEYBOARD_COLORS: Record<'light' | 'dark', KeyRowColors> = {
  light: {
    background: '#CDCED4',
    rowSurface: '#FFFFFF',
    separator: 'rgba(60, 60, 67, 0.29)',
    toolbarTint: '#000000',
    controlAccent: '#007AFF',
    secondaryLabel: 'rgba(60, 60, 67, 0.6)',
  },
  dark: {
    background: '#2A2C2E',
    rowSurface: '#5B5E62',
    separator: 'rgba(84, 84, 88, 0.65)',
    toolbarTint: '#FFFFFF',
    controlAccent: '#0A84FF',
    secondaryLabel: 'rgba(235, 235, 245, 0.6)',
  },
};

function tick(feedback: 'light' | 'selection' = 'light') {
  const request = feedback === 'selection'
    ? Haptics.selectionAsync()
    : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  // The key still works when the device cannot give feedback.
  void request.catch(() => {});
}

/**
 * The strip docked on top of the software keyboard, or at the bottom of the
 * Terminal Screen while the keyboard is down: the keys a phone keyboard
 * lacks, in three sections.
 *
 * All of it is React Native. Each fixed section has a sticky key that must
 * draw as *held*, and the middle scrolls sideways; neither has a SwiftUI
 * equivalent reachable through `@expo/ui`.
 */
export function KeyRow(props: KeyRowProps) {
  const { armed, onArm, onKey, onSymbol, keysDisabled } = props;
  const scheme = useColorScheme() === 'light' ? 'light' : 'dark';
  const palette = KEYBOARD_COLORS[scheme];
  const [bubble, setBubble] = useState<Bubble | null>(null);

  const fixedKey = (each: ModifierKey | NamedKey) => {
    if (each.kind === 'modifier' && each.modifier !== 'alt') {
      const held = armed[each.modifier];
      return (
        <QuickActionKey key={each.spoken + (keysDisabled ? '-disabled' : '')} label={each.spoken} modifier={each.modifier}
          held={held} disabled={keysDisabled} palette={palette} tiles={props.quickActions[each.modifier]}
          style={styles.key} keyWidth={KEY_WIDTH}
          onTap={() => { tick('selection'); onArm(each.modifier); }}
          onOpen={() => tick('selection')}
          onSelect={id => { tick(); props.onQuickAction(id); }}>
          {held && <View style={[styles.held, { backgroundColor: palette.controlAccent }]} />}
          <Text allowFontScaling={false} style={[styles.keyLabel, { color: held ? palette.controlAccent : palette.toolbarTint }]}>{each.label}</Text>
        </QuickActionKey>
      );
    }
    return each.kind === 'modifier' ? (
      <FixedKey
        key={each.spoken}
        label={each.spoken}
        held={armed[each.modifier]}
        feedback="selection"
        disabled={keysDisabled}
        palette={palette}
        onPress={() => onArm(each.modifier)}>
        {each.label}
      </FixedKey>
    ) : (
      <FixedKey
        key={each.spoken}
        label={each.spoken}
        disabled={keysDisabled}
        palette={palette}
        onPress={() => onKey(each)}>
        {each.label}
      </FixedKey>
    );
  };

  return (
    <View style={{ backgroundColor: palette.background, paddingBottom: props.below }}>
      <View style={styles.row}>
        {LEFT_KEYS.map(fixedKey)}
        <Divider palette={palette} />
        <PairStrip
          disabled={keysDisabled}
          palette={palette}
          onSymbol={(symbol) => {
            tick();
            onSymbol(symbol);
          }}
          onBubble={setBubble}
        />
        <Divider palette={palette} />
        <ArrowStick disabled={keysDisabled} palette={palette} onKey={onKey} onBubble={setBubble} />
        {props.onPanes ? (
          <FixedKey
            label="Panes"
            disabled={props.panesDisabled}
            palette={palette}
            onPress={props.onPanes}
            symbol="square.grid.2x2"
          />
        ) : null}
        {fixedKey(COMMAND_KEY)}
        <FixedKey
          label="Voice typing"
          disabled={!props.onDictate}
          palette={palette}
          onPress={() => props.onDictate?.()}
          symbol="mic"
        />
        <FixedKey
          label="Keyboard"
          palette={palette}
          onPress={props.onKeyboard}
          symbol={props.keyboardVisible ? 'keyboard.chevron.compact.down' : 'keyboard'}
        />
      {bubble ? (
        <View
          pointerEvents="none"
          style={[
            styles.bubble,
            {
              left: bubble.center - BUBBLE_WIDTH / 2,
              bottom: ROW_HEIGHT + 6,
              backgroundColor: palette.rowSurface,
              borderColor: palette.separator,
            },
          ]}>
          {bubble.kind === 'pair' ? (
            <PairSymbols
              pair={bubble.pair}
              progress={bubble.progress}
              height={BUBBLE_HEIGHT}
              fontSize={BUBBLE_FONT_SIZE}
              palette={palette}
            />
          ) : (
            <Text allowFontScaling={false} style={[styles.bubbleLabel, { color: palette.toolbarTint }]}>
              {bubble.symbol}
            </Text>
          )}
        </View>
      ) : null}
      </View>
    </View>
  );
}

type Bubble =
  | { kind: 'pair'; pair: PairKey; progress: SharedValue<number>; center: number }
  | { kind: 'arrow'; symbol: string; center: number };

function Divider({ palette }: { palette: KeyRowColors }) {
  return <View style={[styles.divider, { backgroundColor: palette.secondaryLabel }]} />;
}

function FixedKey({
  label,
  feedback = 'light',
  held = false,
  disabled = false,
  palette,
  onPress,
  symbol,
  children,
}: {
  /** What the accessibility tree says, and what every e2e suite presses by. */
  label: string;
  feedback?: 'light' | 'selection';
  held?: boolean;
  disabled?: boolean;
  palette: KeyRowColors;
  onPress: () => void;
  symbol?: SFSymbol;
  children?: string;
}) {
  const color = held ? palette.controlAccent : palette.toolbarTint;
  return (
    <Pressable
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: held, disabled }}
      onPress={() => {
        tick(feedback);
        onPress();
      }}
      style={({ pressed }) => [styles.key, disabled ? styles.dim : null, pressed && { backgroundColor: palette.rowSurface, borderRadius: KEY_HEIGHT / 2 }]}>
      {/* A circle, not a capsule the shape of the key: a held modifier should
          read as a key pressed down, and a tall rounded rectangle reads as a
          segmented control instead. */}
      {held ? <View style={[styles.held, { backgroundColor: palette.controlAccent }]} /> : null}
      {symbol ? (
        <SymbolView name={symbol} size={SYMBOL_SIZE} tintColor={color} />
      ) : (
        <Text allowFontScaling={false} style={[styles.keyLabel, { color }]}>
          {children}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * The middle section: the pairs, scrolling sideways.
 *
 * It takes the width the fixed sections leave and sizes the pairs from it, so
 * that a whole number of them fit with the same gap at each end. A fixed pair
 * width leaves a remainder, which shows as a sliver of the next key.
 *
 * Each end fades out while there are more pairs past it.
 */
function PairStrip({
  disabled,
  palette,
  onSymbol,
  onBubble,
}: {
  disabled: boolean;
  palette: KeyRowColors;
  onSymbol: (symbol: string) => void;
  onBubble: (bubble: Bubble | null) => void;
}) {
  const [width, setWidth] = useState(0);
  const visible = Math.min(
    PAIR_KEYS.length,
    Math.max(1, Math.floor((width - EDGE * 2) / PAIR_MIN_WIDTH)),
  );
  const pairWidth = width > 0 ? (width - EDGE * 2) / visible : 0;
  const [more, setMore] = useState<ScrollEdges>({ before: false, after: false });
  const extent = useRef<ScrollExtent>({ offset: 0, viewport: 0, content: 0 });

  const measure = (change: Partial<ScrollExtent>) => {
    const { offset, viewport, content } = Object.assign(extent.current, change);
    const next = { before: offset > 1, after: offset + viewport < content - 1 };
    setMore((previous) =>
      previous.before === next.before && previous.after === next.after ? previous : next,
    );
  };

  return (
    <MaskedView
      style={styles.strip}
      maskElement={
        <View style={styles.fadeMask}>
          <View style={more.before ? styles.fadeIn : styles.fadeNone} />
          <View style={styles.opaque} />
          <View style={more.after ? styles.fadeOut : styles.fadeNone} />
        </View>
      }>
      <ScrollView
        horizontal
        style={styles.pairsScroll}
        onLayout={({ nativeEvent }) => {
          setWidth(nativeEvent.layout.width);
          measure({ viewport: nativeEvent.layout.width });
        }}
        onContentSizeChange={(content) => measure({ content })}
        onScroll={({ nativeEvent }) => measure({ offset: nativeEvent.contentOffset.x })}
        scrollEventThrottle={16}
        showsHorizontalScrollIndicator={false}
        // A key half off the edge is a key nobody can read, and the natural
        // resting place of a sideways scroll is on a boundary between them.
        decelerationRate="fast"
        snapToInterval={pairWidth || undefined}
        snapToAlignment="start"
        contentContainerStyle={styles.pairs}
        keyboardShouldPersistTaps="always">
        {PAIR_KEYS.map((pair) => (
          <PairKeyView
            key={pair.spoken}
            pair={pair}
            width={pairWidth}
            disabled={disabled}
            palette={palette}
            onSymbol={onSymbol}
            onBubble={onBubble}
          />
        ))}
      </ScrollView>
    </MaskedView>
  );
}

/** Whether there is more of a scroll view past each of its ends. */
interface ScrollEdges {
  before: boolean;
  after: boolean;
}

/** Where a horizontal scroll view is, in points: what it shows of what it holds. */
interface ScrollExtent {
  offset: number;
  viewport: number;
  content: number;
}

/**
 * One pair key: the iPad keyboard's flick down. A sideways drag is the scroll
 * view's: it takes the touch away and nothing is typed.
 */
function PairKeyView({
  pair,
  width,
  disabled,
  palette,
  onSymbol,
  onBubble,
}: {
  pair: PairKey;
  width: number;
  disabled: boolean;
  palette: KeyRowColors;
  onSymbol: (symbol: string) => void;
  onBubble: (bubble: Bubble | null) => void;
}) {
  const touch = useRef<{ startY: number; flicked: boolean } | null>(null);
  const progress = useSharedValue(0);

  const begin = ({ nativeEvent }: GestureResponderEvent) => {
    const center = nativeEvent.pageX - nativeEvent.locationX + width / 2;
    touch.current = { startY: nativeEvent.pageY, flicked: false };
    progress.value = 0;
    onBubble({ kind: 'pair', pair, progress, center });
  };
  const move = ({ nativeEvent }: GestureResponderEvent) => {
    const current = touch.current;
    if (!current) return;
    const dragged = Math.min(Math.max((nativeEvent.pageY - current.startY) / FLICK, 0), 1);
    current.flicked = dragged === 1;
    progress.value = dragged;
  };
  const end = (type: boolean) => {
    const current = touch.current;
    touch.current = null;
    onBubble(null);
    progress.value = withSpring(0, SPRING_BACK);
    if (type && current && !disabled) onSymbol(current.flicked ? pair.alternate : pair.main);
  };

  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={pair.spoken}
      accessibilityState={{ disabled }}
      // VoiceOver has no drag down, so the alternate symbol is an action of its own.
      accessibilityActions={[{ name: 'activate' }, { name: 'alternate', label: pair.alternate }]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (disabled) return;
        if (nativeEvent.actionName === 'activate') onSymbol(pair.main);
        if (nativeEvent.actionName === 'alternate') onSymbol(pair.alternate);
      }}
      onStartShouldSetResponder={() => !disabled}
      onResponderGrant={begin}
      onResponderMove={move}
      onResponderRelease={() => end(true)}
      onResponderTerminate={() => end(false)}
      style={[styles.pair, { width }, disabled ? styles.dim : null]}>
      <PairSymbols
        pair={pair}
        progress={progress}
        height={KEY_HEIGHT}
        fontSize={PAIR_FONT_SIZE}
        palette={palette}
      />
    </View>
  );
}

/**
 * Both symbols are set at full size and scaled down, so the one that ends
 * large is drawn sharp. Their spacing comes from the line height, not the
 * frame: brackets and braces fill almost the whole line.
 */
function PairSymbols({
  pair,
  progress,
  height,
  fontSize,
  palette,
}: {
  pair: PairKey;
  progress: SharedValue<number>;
  height: number;
  fontSize: number;
  palette: KeyRowColors;
}) {
  const lineHeight = Math.round(fontSize * 1.2);
  const lift = (lineHeight * (1 + ALTERNATE_SCALE)) / 2;
  const rest = lift / 2;
  const { secondaryLabel, toolbarTint } = palette;
  const main = useAnimatedStyle(() => ({
    opacity: 1 - progress.value,
    transform: [
      { translateY: rest + (progress.value * height) / 2 },
      { scale: 1 - 0.3 * progress.value },
    ],
  }));
  const alternate = useAnimatedStyle(() => ({
    color: interpolateColor(progress.value, [0, 1], [secondaryLabel, toolbarTint]),
    transform: [
      { translateY: (rest - lift) * (1 - progress.value) },
      { scale: ALTERNATE_SCALE + (1 - ALTERNATE_SCALE) * progress.value },
    ],
  }));

  return (
    // Not a touch target, so `locationX` is measured from the key.
    <View pointerEvents="none" style={styles.pairSymbols}>
      <Animated.Text
        allowFontScaling={false}
        style={[styles.pairSymbol, { fontSize, lineHeight, color: toolbarTint }, main]}>
        {pair.main}
      </Animated.Text>
      <Animated.Text allowFontScaling={false} style={[styles.pairSymbol, { fontSize, lineHeight }, alternate]}>
        {pair.alternate}
      </Animated.Text>
    </View>
  );
}

/**
 * The arrow key: one key for the four arrows, like a joystick.
 *
 * A touch sends nothing. A drag past the dead zone sends the arrow it points
 * at, with the bubble over the key showing which. Held, the arrow repeats
 * until the finger lifts, and moving the finger to another side changes the
 * arrow without lifting.
 */
function ArrowStick({
  disabled,
  palette,
  onKey,
  onBubble,
}: {
  disabled: boolean;
  palette: KeyRowColors;
  onKey: (key: NamedKey) => void;
  onBubble: (bubble: Bubble | null) => void;
}) {
  const stick = useRef<StickState>({ phase: 'idle' });
  // A repeat must send with the modifiers armed *now*: the first arrow spends
  // them, and the `onKey` of the render it started in would send them again.
  const latestOnKey = useRef(onKey);
  useEffect(() => {
    latestOnKey.current = onKey;
  });

  const release = useCallback(() => {
    const current = stick.current;
    if (current.phase === 'sending') systemClock.cancel(current.timer);
    stick.current = { phase: 'idle' };
    onBubble(null);
  }, [onBubble]);

  useEffect(() => {
    if (disabled) release();
  }, [disabled, release]);
  useEffect(
    () => () => {
      const current = stick.current;
      if (current.phase === 'sending') systemClock.cancel(current.timer);
    },
    [],
  );

  const repeatAfter = (delay: number): Timer =>
    systemClock.after(delay, () => {
      const current = stick.current;
      if (current.phase !== 'sending') return;
      latestOnKey.current(ARROW_KEYS[current.direction]);
      stick.current = { ...current, timer: repeatAfter(REPEAT_INTERVAL) };
    });

  const begin = ({ nativeEvent }: GestureResponderEvent) => {
    stick.current = {
      phase: 'armed',
      touch: {
        startX: nativeEvent.pageX,
        startY: nativeEvent.pageY,
        center: nativeEvent.pageX - nativeEvent.locationX + KEY_WIDTH / 2,
      },
    };
  };
  const move = ({ nativeEvent }: GestureResponderEvent) => {
    const current = stick.current;
    if (current.phase === 'idle') return;
    const { touch } = current;
    const direction = stickDirection(
      nativeEvent.pageX - touch.startX,
      nativeEvent.pageY - touch.startY,
    );
    if (direction === null) return;
    if (current.phase === 'sending') {
      if (current.direction === direction) return;
      systemClock.cancel(current.timer);
    } else {
      tick();
    }
    const key = ARROW_KEYS[direction];
    latestOnKey.current(key);
    onBubble({ kind: 'arrow', symbol: key.label, center: touch.center });
    stick.current = { phase: 'sending', touch, direction, timer: repeatAfter(REPEAT_DELAY) };
  };

  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel="arrows"
      accessibilityState={{ disabled }}
      // VoiceOver has no drag, so each arrow is an action of its own.
      accessibilityActions={STICK_ACTIONS}
      onAccessibilityAction={({ nativeEvent }) => {
        const action = STICK_ACTIONS.find((each) => each.name === nativeEvent.actionName);
        if (action && !disabled) {
          tick();
          onKey(ARROW_KEYS[action.name]);
        }
      }}
      onStartShouldSetResponder={() => !disabled}
      onResponderTerminationRequest={() => false}
      onResponderGrant={begin}
      onResponderMove={move}
      onResponderRelease={release}
      onResponderTerminate={release}
      style={[styles.key, disabled ? styles.dim : null]}>
      {/* Not a touch target, so `locationX` is measured from the key. */}
      <View pointerEvents="none">
        <SymbolView
          name="arrow.up.and.down.and.arrow.left.and.right"
          size={SYMBOL_SIZE}
          tintColor={palette.toolbarTint}
        />
      </View>
    </View>
  );
}

/** Where a touch on the arrow key landed, and the key's centre across the row. */
interface StickTouch {
  startX: number;
  startY: number;
  center: number;
}

/**
 * The arrow key's touch: none, one still inside the dead zone, or one sending
 * an arrow with the timer for its next repeat.
 */
type StickState =
  | { phase: 'idle' }
  | { phase: 'armed'; touch: StickTouch }
  | {
      phase: 'sending';
      touch: StickTouch;
      direction: ArrowDirection;
      timer: Timer;
    };

const STICK_ACTIONS = [
  { name: 'up', label: 'Up' },
  { name: 'down', label: 'Down' },
  { name: 'left', label: 'Left' },
  { name: 'right', label: 'Right' },
] satisfies { name: ArrowDirection; label: string }[];

/** 44 pt is the iOS touch minimum. */
const ROW_HEIGHT = 44;
export const KEY_ROW_HEIGHT = ROW_HEIGHT;
const KEY_HEIGHT = 38;

/**
 * How wide a fixed key is.
 *
 * Sized from the middle: the pairs get what the fixed sections leave. Nine
 * of these, the dividers and the strip's padding come to 296 pt, which
 * leaves two whole pairs on a 393 pt phone and three on a 402 pt one.
 */
const KEY_WIDTH = 30;

/** How far each end of the pairs fades out while there are more past it. */
const FADE = 32;

const SYMBOL_SIZE = 16;

/** The disc behind a held modifier. */
const DISC = 30;

/** The narrowest a pair may be before the strip shows one fewer of them. */
const PAIR_MIN_WIDTH = 32;

/** The gap at each end of the strip, and of the pairs. */
const EDGE = 4;

/** How far down a touch on a pair goes before it means the alternate symbol. */
const FLICK = 14;

const PAIR_FONT_SIZE = 16;

const ALTERNATE_SCALE = 0.6;

const SPRING_BACK = { mass: 1, stiffness: 320, damping: 36 };

const BUBBLE_WIDTH = 44;
const BUBBLE_HEIGHT = 48;
const BUBBLE_FONT_SIZE = 24;

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    height: ROW_HEIGHT,
    paddingHorizontal: EDGE,
  },
  // The scroll view takes the strip's whole height, so a touch anywhere in
  // the middle section scrolls it.
  strip: {
    flex: 1,
    alignSelf: 'stretch',
  },
  divider: {
    width: 1,
    height: 22,
    marginHorizontal: 4,
  },
  fadeMask: {
    flex: 1,
    flexDirection: 'row',
  },
  opaque: {
    flex: 1,
    backgroundColor: 'black',
  },
  fadeNone: {
    width: FADE,
    backgroundColor: 'black',
  },
  fadeIn: {
    width: FADE,
    experimental_backgroundImage: 'linear-gradient(to right, transparent, black)',
  },
  fadeOut: {
    width: FADE,
    experimental_backgroundImage: 'linear-gradient(to right, black, transparent)',
  },
  key: {
    width: KEY_WIDTH,
    height: KEY_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyLabel: {
    fontSize: 15,
    fontWeight: '500',
  },
  held: {
    position: 'absolute',
    width: DISC,
    height: DISC,
    borderRadius: DISC / 2,
    opacity: 0.25,
  },
  pairsScroll: {
    flex: 1,
  },
  pairs: {
    alignItems: 'center',
    paddingHorizontal: EDGE,
  },
  pair: {
    height: KEY_HEIGHT,
    justifyContent: 'center',
  },
  pairSymbols: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pairSymbol: {
    position: 'absolute',
    fontWeight: '500',
  },
  bubble: {
    position: 'absolute',
    width: BUBBLE_WIDTH,
    height: BUBBLE_HEIGHT,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubbleLabel: {
    fontSize: 24,
    fontWeight: '500',
  },
  dim: {
    opacity: 0.35,
  },
});
