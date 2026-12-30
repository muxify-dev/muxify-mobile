import { PlatformColor } from 'react-native';
import { Button, HStack, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  font,
  foregroundColor,
  foregroundStyle,
  frame,
  labelStyle,
  lineLimit,
  minimumScaleFactor,
} from '@expo/ui/swift-ui/modifiers';

import type { SheetPalette } from '@/constants/app-theme';

import { HEADER_HEIGHT } from './sheet-layout';

/**
 * Close on the left, title centred over it, with an optional grey line under the title. The top of every sheet.
 *
 * `role="close"` rather than an xmark of our own. The glyph used to sit off
 * centre, and the reason is in the Button's own contract: `systemImage` is
 * "only used when `label` is provided", so `label=""` was still a label — an
 * empty title laid out beside the icon, pushing it off the middle of its own
 * button. The close role draws the system's circular xmark, centred, with no
 * title slot to be empty.
 *
 * The accessibility label is still set by hand: the role draws a glyph, and a
 * glyph is unreadable to anything but an eye and unpressable to the e2e suite.
 */
export function SheetHeader({ title, detail, answer, onDismiss }: { answer?: { width: number; text: string; busy: boolean; onPress?: () => void }; title: string; detail?: string; onDismiss: () => void }) {
  return (
    <ZStack>
      <VStack spacing={0}>
        <Text modifiers={[font({ textStyle: 'headline' })]}>{title}</Text>
        {detail === undefined ? null : (
          <Text modifiers={[font({ textStyle: 'caption' }), foregroundStyle({ type: 'hierarchical', style: 'secondary' }), lineLimit(1)]}>{detail}</Text>
        )}
      </VStack>
      <HStack modifiers={[frame({ height: HEADER_HEIGHT })]}>
        <Button
          role="close"
          onPress={onDismiss}
          modifiers={[
            labelStyle('iconOnly'),
            buttonStyle('glass'),
            buttonBorderShape('circle'),
            frame({ width: 34, height: 34 }),
            accessibilityLabel(`Close ${title}`),
          ]}
        />
        <Spacer />
        {answer ? (
          <Button onPress={answer.onPress} modifiers={[buttonStyle('plain'), frame({ maxWidth: answer.width, alignment: 'trailing' }), accessibilityLabel(answer.text)]}>
            <Text modifiers={[font({ textStyle: 'caption' }), lineLimit(1), minimumScaleFactor(0.7), foregroundColor(PlatformColor(answer.busy ? 'systemOrange' : 'systemRed'))]}>
              {answer.text}
            </Text>
          </Button>
        ) : null}
      </HStack>
    </ZStack>
  );
}

/** A line of explanation where a sheet's content would be. */
export function SheetNote({ children, palette }: { children: string; palette: SheetPalette }) {
  return (
    <HStack>
      <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondary)]}>{children}</Text>
      <Spacer />
    </HStack>
  );
}
