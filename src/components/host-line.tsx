import { LabeledContent, Section, Text } from '@expo/ui/swift-ui';
import { listRowBackground } from '@expo/ui/swift-ui/modifiers';

import type { Appearance } from '@/constants/app-theme';

/** The first row of a sheet that changes one Host: which Host that is. Nothing while one Host is shown (ADR 0111). */
export function HostLine({ hostName, palette }: { hostName: string | undefined; palette: Appearance }) {
  if (hostName === undefined) return null;
  return (
    <Section modifiers={[listRowBackground(palette.rowSurface)]}>
      <LabeledContent label="Host"><Text>{hostName}</Text></LabeledContent>
    </Section>
  );
}
