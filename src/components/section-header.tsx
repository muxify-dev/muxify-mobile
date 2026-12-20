import { Text } from '@expo/ui/swift-ui';
import { accessibilityLabel, font, foregroundColor } from '@expo/ui/swift-ui/modifiers';

import type { Appearance } from '@/constants/app-theme';

/**
 * A section's title, in a grey that is actually legible on the Form's background.
 * `label` is what VoiceOver reads for it. It goes here and not on the Section, because
 * SwiftUI gives a Section's label to each row in it too.
 */
export function SectionHeader({ children, palette, label }: { children: string; palette: Appearance; label?: string }) {
  return (
    <Text modifiers={[font({ textStyle: 'footnote', weight: 'semibold' }), foregroundColor(palette.sectionHeader),
      ...(label ? [accessibilityLabel(label)] : [])]}>
      {children}
    </Text>
  );
}
