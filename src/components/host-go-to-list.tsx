import { Button, ContextMenu, HStack, ProgressView, Section, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { accessibilityLabel, bold, buttonStyle, disabled, font, foregroundColor, frame, lineLimit, listRowBackground, opacity } from '@expo/ui/swift-ui/modifiers';

import { splitGraphemes } from 'unicode-segmenter/grapheme';

import { GoToHeader, type FolderResult, type GoToGroup } from '@/components/go-to-list';
import { SectionHeader } from '@/components/section-header';
import { DENSE_ROW_TEXT, TAPPABLE_ROW } from '@/components/tappable-row';
import { MarkImage } from '@/components/topic-marks';
import type { Appearance } from '@/constants/app-theme';
import type { GoToSection, GoToText, HostGoToRow } from '@/topics/go-to-answer';
import { WAKE_ICON, WAKE_LABEL, type Wake } from '@/topics/wake-topic';

const WAKES: readonly Wake[] = ['reopen', 'start-fresh'];

/** What the long-press menu of a row with a folder does with the folder's path. */
export interface PathActions {
  result?: { path: string; ok: boolean } | null;
  copy: (path: string) => void;
  /** Null where the screen has no Pane to paste into. */
  paste: ((path: string) => void) | null;
}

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

export function HostGoToList({ result, dimTopics, dimSessions, sections, highlighted, palette, locked, onPick, onWake, paths, opening, group }: {
  dimTopics?: boolean; dimSessions?: boolean;
  sections: GoToSection[]; highlighted: number; palette: Appearance;
  /** The header of the group that these rows start, on the first Section. */
  group?: GoToGroup;
  result?: FolderResult;
  locked: boolean; onPick: (row: HostGoToRow, another?: boolean) => void;
  /** Wakes the Dormant Board Session of a row, from its long-press menu. A tap on the row Reopens it. */
  onWake: (row: HostGoToRow, wake: Wake) => void;
  /** Copy Path and Paste Path in the long-press menu of a row with a folder. Paste Path only where the screen gives it. */
  paths: PathActions;
  /** Whether what the row opens is opening now, from a tap on it: the row shows a spinner. */
  opening?: (row: HostGoToRow) => boolean;
}) {
  let index = 0;
  return sections.map((section, at) => {
    const title = at === 0 && group ? [group.title, section.title].filter((part) => part !== null).join(' · ') : section.title;
    return (
    <Section key={section.id}
      header={at === 0 && group ? <GoToHeader group={group} palette={palette} title={title ?? group.title} />
        : title === null ? undefined : <SectionHeader palette={palette}>{title}</SectionHeader>}
      modifiers={[listRowBackground(palette.rowSurface), DENSE_ROW_TEXT]}>
      {section.rows.map((row) => {
        const dimmed = 'session' in row.target ? dimSessions : dimTopics;
        const status = 'session_path' in row.target && row.target.session_path.directory === result?.directory ? result : undefined;
        const copied = paths.result?.path === row.path ? paths.result : null;
        const line = (
          <Button key={row.id} onPress={status ? status.onPress : () => onPick(row)} modifiers={[buttonStyle('plain'), disabled(status ? !status.onPress : locked), opacity(dimmed ? 0.5 : 1), accessibilityLabel(status?.text ?? rowLabel(row))]}>
            <HStack spacing={8} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW]}>
              {row.mark ? <MarkImage mark={row.mark} palette={palette} /> : null}
              <VStack spacing={2} alignment="leading">
                <Text modifiers={[font({ textStyle: 'body' }), lineLimit(1)]}>{markedText(row.title)}</Text>
                {row.detail.text ? <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondaryLabel), lineLimit(1)]}>{markedText(row.detail)}</Text> : null}
              </VStack>
              <Spacer />
              {opening?.(row) ? <ProgressView /> : <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(status?.color ?? (copied ? copied.ok ? palette.controlAccent : palette.destructive : palette.secondaryLabel)), lineLimit(1)]}>{status?.text ?? (copied ? copied.ok ? 'Path copied' : 'Copy failed' : row.trailing)}</Text>}
              {index++ === highlighted ? <Text>↩</Text> : null}
            </HStack>
          </Button>
        );
        const { path } = row;
        const items = [
          ...(path !== null && paths.paste ? [<Button key="paste" label="Paste Path" systemImage="doc.on.clipboard" onPress={() => paths.paste?.(path)} />] : []),
          ...(path !== null ? [<Button key="copy" label="Copy Path" systemImage="doc.on.doc" onPress={() => paths.copy(path)} />] : []),
          ...('board_session' in row.target
            ? WAKES.map((wake) => <Button key={wake} label={WAKE_LABEL[wake]} systemImage={WAKE_ICON[wake]} onPress={() => onWake(row, wake)} />)
            : []),
          ...('session_path' in row.target ? [<Button key="here" label="New Session here" systemImage="plus" onPress={() => onPick(row, true)} />] : []),
        ];
        if (items.length === 0) return line;
        return <ContextMenu key={row.id}>
          <ContextMenu.Items>{items}</ContextMenu.Items>
          <ContextMenu.Trigger>{line}</ContextMenu.Trigger>
        </ContextMenu>;
      })}
    </Section>
    );
  });
}
