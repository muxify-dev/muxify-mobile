import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { SymbolView } from 'expo-symbols';
import type { SFSymbol } from 'sf-symbols-typescript';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Appearance } from '@/constants/app-theme';
import { Fonts } from '@/constants/theme';

export interface BannerAction {
  id: string;
  label: string;
  onPress: () => void;
  /** The one action the Banner is really asking for; drawn in the accent. */
  prominent?: boolean;
  /** Shown and not pressable: the action exists, and cannot be done now. */
  disabled?: boolean;
  testID?: string;
}

export interface BannerProps {
  title: string;
  /** The title is text from a terminal, and is set in the terminal's kind of type. */
  code?: boolean;
  body?: string;
  showFullBody?: boolean;
  /**
   * What leads the text. A spinner while something is being waited on, a
   * symbol when the Banner is reporting something that has already happened.
   */
  leading: { busy: true } | { symbol: SFSymbol };
  /** Neutral for something in progress; warning for something that went wrong. */
  tone: 'neutral' | 'warning';
  actions?: BannerAction[];
  /** Draws a ✕ that calls this. */
  onClose?: () => void;
  /** The app's Appearance, not the phone's: the glass is drawn to match it. */
  appearance: 'light' | 'dark';
  /**
   * A card is glass, and its title takes two lines. A bar is solid, in the
   * palette's row colour, and its title takes one line and ends in "…" before
   * it pushes the action off: it sits on the terminal for as long as its state
   * lasts, and terminal text through glass is hard to read.
   */
  shape?: 'card' | 'bar';
  palette: Appearance;
  accessibilityLabel: string;
  testID?: string;
}

/**
 * A Banner: the Terminal Screen's one kind of notice.
 *
 * A Liquid Glass card under the status bar, the way iOS delivers a notification
 * over whatever is on screen, rather than a dark bar along the bottom that was
 * neither the system's nor the terminal's. It is drawn in the app's
 * Appearance — the glass is told which one, since on its own it would follow
 * the phone's setting and a light phone would put a white card over a dark
 * terminal — and its text in the chrome's system colours. See appearanceFor.
 *
 * With a single action the action sits at the trailing edge, where iOS puts the
 * one thing a banner asks of you; with more than one they get a row of their
 * own under the text, because two verbs side by side at the edge are a coin
 * toss for a thumb.
 */
export function Banner({
  title,
  code = false,
  body,
  showFullBody = false,
  leading,
  tone,
  actions = [],
  onClose,
  appearance,
  shape = 'card',
  palette,
  accessibilityLabel,
  testID,
}: BannerProps) {
  const toneColor = tone === 'warning' ? palette.destructive : palette.secondaryLabel;
  const trailing = actions.length === 1 ? actions[0] : null;
  const below = actions.length > 1 ? actions : [];

  const content = (
    <>
      <View style={styles.row}>
        <View style={styles.leading}>
          {'busy' in leading ? (
            <ActivityIndicator size="small" color={toneColor} />
          ) : (
            <SymbolView name={leading.symbol} size={20} tintColor={toneColor} />
          )}
        </View>
        <View style={styles.text}>
          <Text style={[styles.title, code && styles.code, { color: palette.toolbarTint }]} numberOfLines={shape === 'bar' ? 1 : 2}>
            {title}
          </Text>
          {body ? (
            <Text style={[styles.body, { color: palette.secondaryLabel }]} numberOfLines={showFullBody ? undefined : 3}>
              {body}
            </Text>
          ) : null}
        </View>
        {trailing ? <ActionButton action={trailing} palette={palette} /> : null}
        {onClose ? (
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close"
            hitSlop={12}
            testID="banner-close"
            style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
            <SymbolView name="xmark" size={14} weight="semibold" tintColor={palette.secondaryLabel} />
          </Pressable>
        ) : null}
      </View>
      {below.length > 0 ? (
        <View style={styles.actions}>
          {below.map((action) => (
            <ActionButton key={action.id} action={action} palette={palette} />
          ))}
        </View>
      ) : null}
    </>
  );

  // The shadow is the outer view's, not the glass's: the glass clips to its
  // corners, and a shadow inside a clipped view is a shadow nobody sees.
  // Without one the card has no edge at all over a light terminal — Solarized's
  // background and frosted glass over it come out the same near-white.
  return (
    <View style={styles.shadow}>
      {shape === 'card' && isGlassEffectAPIAvailable() ? (
        <GlassView
          style={styles.card}
          glassEffectStyle="regular"
          colorScheme={appearance}
          accessibilityLabel={accessibilityLabel}
          testID={testID}>
          {content}
        </GlassView>
      ) : (
        <View
          style={[
            styles.card,
            styles.plain,
            { backgroundColor: palette.rowSurface, borderColor: palette.separator },
          ]}
          accessibilityLabel={accessibilityLabel}
          testID={testID}>
          {content}
        </View>
      )}
    </View>
  );
}

function ActionButton({ action, palette }: { action: BannerAction; palette: Appearance }) {
  return (
    <Pressable
      onPress={action.onPress}
      disabled={action.disabled}
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityState={{ disabled: action.disabled ?? false }}
      hitSlop={8}
      style={({ pressed }) => [styles.action, (pressed || action.disabled) && styles.pressed]}>
      <Text
        style={[
          styles.actionLabel,
          {
            color: action.prominent === false ? palette.secondaryLabel : palette.controlAccent,
          },
        ]}
        testID={action.testID}>
        {action.label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  shadow: {
    borderRadius: 22,
    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.16)',
  },
  card: {
    // The system's notification card: generous corners, and inset from the
    // sides the same distance as the Key Row is from the bottom.
    borderRadius: 22,
    overflow: 'hidden',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  plain: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  leading: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    flex: 1,
    gap: 1,
  },
  title: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
  code: {
    fontFamily: Fonts.mono,
    fontSize: 13,
    fontWeight: '500',
  },
  body: {
    fontSize: 13,
    lineHeight: 18,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    columnGap: 20,
    rowGap: 6,
    // Lined up with the text, past the leading glyph.
    paddingLeft: 36,
  },
  action: {
    paddingVertical: 4,
    // The title gives way, so the action always shows in full.
    flexShrink: 0,
  },
  actionLabel: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.5,
  },
  close: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
