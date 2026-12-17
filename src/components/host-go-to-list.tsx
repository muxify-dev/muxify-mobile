import { Button, ContextMenu, HStack, ProgressView, Section, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { accessibilityLabel, bold, buttonStyle, disabled, font, foregroundColor, frame, lineLimit, listRowBackground } from '@expo/ui/swift-ui/modifiers';

import { splitGraphemes } from 'unicode-segmenter/grapheme';

import type { GoToGroup } from '@/components/go-to-list';
import { SectionHeader } from '@/components/section-header';
import { TAPPABLE_ROW } from '@/components/tappable-row';
import { MarkImage } from '@/components/topic-marks';
import type { Appearance } from '@/constants/app-theme';
import type { GoToSection, GoToText, HostGoToRow } from '@/topics/go-to-answer';
import { WAKE_ICON, WAKE_LABEL, type Wake } from '@/topics/wake-topic';

const WAKES: readonly Wake[] = ['reopen', 'start-fresh'];

function markedText(value: GoToText) {
  if (!value.marks.length) return value.text;
  const marks = new Set(value.marks);
  const runs: { marked: boolean; text: string }[] = [];
  let index = 0;
  for (const letter of splitGraphemes(value.text)) {
    const marked = marks.has(index++);
    const last = runs.at(-1);
    if (last && last.marked === marked) last.text += letter;
    else runs.push({ marked, text: letter });
  }
  return runs.map((run, i) => (
    <Text key={i} modifiers={run.marked ? [bold()] : []}>{run.text}</Text>
  ));
}

function rowLabel({ target, title }: HostGoToRow): string {
  if ('session' in target) return `Session ${target.session.name}`;
  if ('session_path' in target) return `Folder ${target.session_path.directory}`;
  if ('topic' in target) return `Topic ${title.text}`;
  return `Reopen ${title.text}`;
}

export function HostGoToList({ sections, highlighted, palette, locked, onPick, onWake, opening, group }: {
  sections: GoToSection[]; highlighted: number; palette: Appearance;
  /** The header of the group that these rows start, on the first Section. */
  group?: GoToGroup;
  locked: boolean; onPick: (row: HostGoToRow, another?: boolean) => void;
  /** Wakes the Dormant Board Session of a row, from its long-press menu. A tap on the row Reopens it. */
  onWake: (row: HostGoToRow, wake: Wake) => void;
  /** Whether what the row opens is opening now, from a tap on it: the row shows a spinner. */
  opening?: (row: HostGoToRow) => boolean;
}) {
  let index = 0;
  return sections.map((section, at) => {
    const title = at === 0 && group ? [group.title, section.title].filter((part) => part !== null).join(' · ') : section.title;
    return (
    <Section key={section.id} header={title === null ? undefined : <SectionHeader palette={palette}>{title}</SectionHeader>}
      modifiers={[listRowBackground(palette.rowSurface), ...(at === 0 && group ? [accessibilityLabel(group.label)] : [])]}>
      {section.rows.map((row) => {
        const line = (
          <Button key={row.id} onPress={() => onPick(row)} modifiers={[buttonStyle('plain'), disabled(locked), accessibilityLabel(rowLabel(row))]}>
            <HStack spacing={8} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW]}>
              {row.mark ? <MarkImage mark={row.mark} palette={palette} /> : null}
              <VStack spacing={2} alignment="leading">
                <Text modifiers={[font({ size: 17 }), lineLimit(1)]}>{markedText(row.title)}</Text>
                {row.detail.text ? <Text modifiers={[font({ size: 13 }), foregroundColor(palette.secondaryLabel), lineLimit(1)]}>{markedText(row.detail)}</Text> : null}
              </VStack>
              <Spacer />
              {opening?.(row) ? <ProgressView /> : <Text modifiers={[font({ size: 13 }), foregroundColor(palette.secondaryLabel)]}>{row.trailing}</Text>}
              {index++ === highlighted ? <Text>↩</Text> : null}
            </HStack>
          </Button>
        );
        if ('board_session' in row.target) {
          return <ContextMenu key={row.id}>
            <ContextMenu.Items>
              {WAKES.map((wake) => <Button key={wake} label={WAKE_LABEL[wake]} systemImage={WAKE_ICON[wake]} onPress={() => onWake(row, wake)} />)}
            </ContextMenu.Items>
            <ContextMenu.Trigger>{line}</ContextMenu.Trigger>
          </ContextMenu>;
        }
        if (!('session_path' in row.target)) return line;
        return <ContextMenu key={row.id}>
          <ContextMenu.Items><Button label="New Session here" systemImage="plus" onPress={() => onPick(row, true)} /></ContextMenu.Items>
          <ContextMenu.Trigger>{line}</ContextMenu.Trigger>
        </ContextMenu>;
      })}
    </Section>
    );
  });
}
