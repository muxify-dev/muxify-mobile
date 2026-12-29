import { Button, HStack, Spacer, Text } from '@expo/ui/swift-ui';
import { accessibilityLabel, font, foregroundColor, frame, lineLimit } from '@expo/ui/swift-ui/modifiers';
import { PlatformColor } from 'react-native';

import type { Appearance } from '@/constants/app-theme';

import { SectionHeader } from './section-header';

export function ReadHeader({ children, palette, doing, pending, error, retry }: {
  children: string;
  palette: Appearance;
  doing: string;
  pending: boolean;
  error?: string;
  retry: () => void;
}) {
  const working = pending ? (error ? 'Trying again…' : doing) : null;
  const line = [font({ textStyle: 'footnote' }), lineLimit(1)];
  return (
    <HStack modifiers={[frame({ height: 22 })]}>
      <SectionHeader palette={palette}>{children}</SectionHeader>
      <Spacer />
      {working ? (
        <Text modifiers={[...line, foregroundColor(PlatformColor('systemOrange'))]}>{working}</Text>
      ) : error ? (
        <Button label="Try again" onPress={retry}
          modifiers={[...line, foregroundColor(palette.destructive), accessibilityLabel(`${error} · Try again`)]} />
      ) : null}
    </HStack>
  );
}
