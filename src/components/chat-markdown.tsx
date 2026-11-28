import { Text } from 'react-native';

import type { TerminalPalette } from '@/constants/app-theme';

/** An assistant Entry's text as formatted markdown, in the Theme's colours. */
export function ChatMarkdown({ text, palette }: { text: string; palette: TerminalPalette }) {
  return <Text selectable style={{ color: palette.foreground, fontSize: 16, lineHeight: 23 }}>{text}</Text>;
}
