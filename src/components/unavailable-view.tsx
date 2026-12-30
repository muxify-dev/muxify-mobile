import { Button, GlassEffectContainer, Host, Image, Text, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityHidden,
  accessibilityLabel,
  buttonStyle,
  controlSize,
  environment,
  font,
  foregroundStyle,
  imageScale,
  lineLimit,
  multilineTextAlignment,
} from '@expo/ui/swift-ui/modifiers';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SFSymbol } from 'sf-symbols-typescript';

/** A button of the screen. The first one of a failure is the prominent one. */
export interface UnavailableAction {
  label: string;
  onPress: () => void;
}

interface UnavailableViewProps {
  lead: { kind: 'wait'; content: ReactNode } | { kind: 'failure'; symbol: SFSymbol };
  title: string;
  /** A line under the title in the footnote style, as the Session and Host. */
  subtitle?: string | null;
  /** The reason, in the secondary colour, as `ContentUnavailableView` gives it. */
  description?: string | null;
  /** A line that can come later, in the same style. Null keeps its room empty, so nothing moves when it comes; left out, it takes none. */
  note?: string | null;
  noteColor?: string;
  /** SwiftUI content under the words, as the step list. */
  detail?: ReactNode;
  actions: readonly UnavailableAction[];
  background: ColorValue;
  accent: ColorValue;
  appearance: 'light' | 'dark';
  testID?: string;
}

/**
 * Apple's loading and error layout, with buttons: `ContentUnavailableView`
 * takes only strings, so the same look is built from a stack.
 *
 * Everything is centred. A wait has the animation above the title, and its
 * buttons stay at the bottom of the screen. A failure has a large symbol
 * above the title and its buttons under the words, the first one prominent.
 * The content scrolls when it is taller than the screen, as at the larger
 * Dynamic Type sizes.
 */
export function UnavailableView({
  lead,
  title,
  subtitle,
  description,
  note,
  noteColor,
  detail,
  actions,
  background,
  accent,
  appearance,
  testID,
}: UnavailableViewProps) {
  const insets = useSafeAreaInsets();
  const failed = lead.kind === 'failure';
  const buttons = <Actions actions={actions} prominentFirst={failed} appearance={appearance} />;
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: background }]} testID={testID}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 24, paddingBottom: failed ? insets.bottom + 24 : 24 }]}>
        {lead.kind === 'wait' ? <View style={styles.animation}>{lead.content}</View> : null}
        <Host matchContents={{ vertical: true }} colorScheme={appearance} seedColor={accent} style={styles.host}>
          <VStack spacing={24}>
            <VStack spacing={8}>
              {lead.kind === 'failure' && (
                <Image
                  systemName={lead.symbol}
                  modifiers={[font({ textStyle: 'largeTitle' }), imageScale('large'), foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}
                />
              )}
              <Text modifiers={[font({ textStyle: 'title2', weight: 'bold' }), multilineTextAlignment('center')]}>{title}</Text>
              {subtitle ? (
                <Text
                  modifiers={[
                    font({ textStyle: 'footnote' }),
                    foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                    multilineTextAlignment('center'),
                  ]}>
                  {subtitle}
                </Text>
              ) : null}
              {description ? (
                <Text
                  modifiers={[
                    font({ textStyle: 'body' }),
                    foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                    multilineTextAlignment('center'),
                  ]}>
                  {description}
                </Text>
              ) : null}
              {note === undefined ? null : (
                <Text
                  modifiers={[
                    font({ textStyle: 'body' }),
                    foregroundStyle(noteColor ?? { type: 'hierarchical', style: 'secondary' }),
                    multilineTextAlignment('center'),
                    lineLimit({ min: 2, max: 8 }),
                    accessibilityHidden(note === null),
                  ]}>
                  {note ?? ' '}
                </Text>
              )}
            </VStack>
            {detail}
            {failed ? buttons : null}
          </VStack>
        </Host>
      </ScrollView>
      {failed ? null : (
        <Host
          matchContents={{ vertical: true }}
          colorScheme={appearance}
          seedColor={accent}
          style={[styles.host, styles.bottom, { marginBottom: insets.bottom + 16 }]}>
          {buttons}
        </Host>
      )}
    </View>
  );
}

/** The buttons, stacked in one glass container. SwiftUI content: it goes inside a Host. */
function Actions({
  actions,
  prominentFirst,
  appearance,
}: {
  actions: readonly UnavailableAction[];
  prominentFirst: boolean;
  appearance: 'light' | 'dark';
}) {
  return (
    <GlassEffectContainer spacing={16} modifiers={[environment('colorScheme', appearance)]}>
        <VStack spacing={16}>
          {actions.map(({ label, onPress }, index) => (
            <Button
              key={label}
              label={label}
              onPress={onPress}
              modifiers={[
                buttonStyle(prominentFirst && index === 0 ? 'glassProminent' : 'glass'),
                controlSize('large'),
                accessibilityLabel(label),
              ]}
            />
          ))}
        </VStack>
    </GlassEffectContainer>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 32 },
  animation: { height: 195, marginBottom: 8 },
  host: { alignSelf: 'stretch' },
  bottom: { marginHorizontal: 32 },
});
