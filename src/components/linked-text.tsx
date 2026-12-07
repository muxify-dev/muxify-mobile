import type { ComponentProps } from 'react';
import { Text } from 'react-native';

import { webLinkRuns } from '@/browser/link-rule';
import type { TerminalPalette } from '@/constants/app-theme';

import { SelectableText } from './selectable-text';

/**
 * Plain Entry text that the user can select (ADR 0052) and whose bare
 * http and https URLs open on a tap, through `onLink` (ADR 0061). A URL is a
 * nested `Text`, as a markdown link is in `ChatMarkdown`, so a range selection
 * still spans the whole text. A text with no URL is the plain text.
 */
export function LinkedText({ text, onLink, palette, ...props }: Omit<ComponentProps<typeof SelectableText>, 'children'> & {
  text: string;
  onLink: (url: string) => void;
  palette: TerminalPalette;
}) {
  const runs = webLinkRuns(text);
  const hasLink = runs.some((run) => run.url !== null);
  return (
    <SelectableText {...props}>
      {hasLink
        ? runs.map((run, i) => {
            const { url } = run;
            return url === null ? run.text : (
              <Text key={i} style={{ color: palette.blue, textDecorationLine: 'underline' }} onPress={() => onLink(url)}>{run.text}</Text>
            );
          })
        : text}
    </SelectableText>
  );
}
