import { Button, HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import type { SFSymbol } from 'sf-symbols-typescript';
import {
  accessibilityLabel,
  accessibilityValue,
  buttonStyle,
  font,
  foregroundColor,
  frame,
  lineLimit,
  monospacedDigit,
  truncationMode,
} from '@expo/ui/swift-ui/modifiers';

import { TAPPABLE_ROW } from '@/components/tappable-row';
import type { Appearance } from '@/constants/app-theme';

/**
 * A Settings row that pushes a page, as a row of iOS Settings has it: the
 * glyph, the title in the label colour, the value in grey, and a grey chevron
 * at the end. `NavigationLink` cannot push on the app's UIKit stack, so this is
 * a plain Button that draws the chevron itself.
 *
 * `subtitle` goes under the title, for a row that names more than one word of
 * what the page holds. `value` is the short value at the end, such as a count.
 */
export function PushRow({
  title,
  systemImage,
  subtitle,
  value,
  label = title,
  palette,
  onPress,
}: {
  title: string;
  /** The glyph at the start. A row of a list of like things, such as the Logs, has none. */
  systemImage?: SFSymbol;
  subtitle?: string;
  value?: string;
  /** What VoiceOver and the e2e suites call the row. The title by default. */
  label?: string;
  palette: Appearance;
  onPress: () => void;
}) {
  return (
    <Button
      onPress={onPress}
      modifiers={[
        buttonStyle('plain'),
        accessibilityLabel(label),
        ...(value === undefined ? [] : [accessibilityValue(value)]),
      ]}>
      <HStack spacing={12} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW]}>
        {systemImage === undefined ? null : (
          <Image systemName={systemImage} size={17} color={palette.controlAccent} />
        )}
        {subtitle === undefined ? (
          <Text>{title}</Text>
        ) : (
          <VStack spacing={2} alignment="leading">
            <Text modifiers={[font({ textStyle: 'body' }), lineLimit(1), truncationMode('tail')]}>{title}</Text>
            <Text
              modifiers={[
                font({ textStyle: 'footnote' }),
                foregroundColor(palette.secondaryLabel),
                lineLimit(1),
                truncationMode('tail'),
              ]}>
              {subtitle}
            </Text>
          </VStack>
        )}
        <Spacer />
        {value === undefined ? null : (
          <Text modifiers={[monospacedDigit(), foregroundColor(palette.secondaryLabel)]}>{value}</Text>
        )}
        <Image systemName="chevron.right" size={13} color={palette.chevron} />
      </HStack>
    </Button>
  );
}
