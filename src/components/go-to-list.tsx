import type { ColorValue } from 'react-native';
import { Button, ContextMenu, HStack, Image, ProgressView, Section, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonStyle,
  disabled,
  font,
  foregroundColor,
  frame,
  lineLimit,
  listRowBackground,
  opacity,
} from '@expo/ui/swift-ui/modifiers';
import type { SFSymbol } from 'expo-symbols';

import { SectionHeader } from '@/components/section-header';
import { DENSE_ROW_TEXT, TAPPABLE_ROW } from '@/components/tappable-row';
import type { Appearance } from '@/constants/app-theme';
import type { GoToRow } from '@/domain/go-to';
import { timeAgoFrom } from '@/lib/relative-time';

export interface FolderResult {
  directory: string;
  text: string;
  color: ColorValue;
  onPress?: () => void;
}

export type FolderRow = Extract<GoToRow, { kind: 'path' | 'typed' }>;

export function goToRowKey(row: GoToRow): string {
  switch (row.kind) {
    case 'session':
      return `session:${row.name}`;
    case 'path':
      return `path:${row.path.directory}`;
    case 'typed':
      return 'typed';
  }
}

/** The header of one Host's group in Home's Go to: the Host's name, and what VoiceOver calls the group. */
export interface GoToGroup {
  title: string;
  label: string;
  status?: React.ReactNode;
}

export function GoToHeader({ group, palette, title }: {
  group: GoToGroup;
  palette: Appearance;
  title?: string;
}) {
  return (
    <HStack modifiers={[frame({ height: 22 })]}>
      <SectionHeader palette={palette} label={group.label}>{title ?? group.title}</SectionHeader>
      <Spacer />
      {group.status}
    </HStack>
  );
}

/** Whether a Go to list draws its Section: it has rows, or it says that nothing matches. */
export function goToListDraws(rows: number, listed: number | undefined, reading: GoToListReading): boolean {
  return rows > 0 || ((listed ?? rows) === 0 && !reading.isPending && !reading.failed);
}

/** What the rows of a Go to list say about the read: it runs, or it failed. */
export interface GoToListReading {
  isPending: boolean;
  failed: boolean;
}

/**
 * The rows of a Go to list, as Sections of the Form around them. One row is
 * highlighted: Return picks it, and the List Keys move it. The rows stay while
 * the next answer is on its way; the screen draws the read's own line above
 * them, with a Screen Notice.
 */
export function GoToList({
  dimSessions,
  result,
  rows,
  highlighted,
  reading,
  palette,
  now,
  locked,
  onPick,
  folderMenu,
  listed,
  opening,
  group,
}: {
  /** The header of the group that these rows start. */
  group?: GoToGroup;
  dimSessions?: boolean;
  rows: readonly GoToRow[];
  /** How many rows the whole list has, mounted or not: the Host's and these. Nothing matches only when it is 0. */
  listed?: number;
  /** The index of the row that Return picks. */
  highlighted: number;
  reading: GoToListReading;
  palette: Appearance;
  /** The time that "2 hr ago" counts from. */
  now: Date;
  /** While a pick runs, no row takes a tap. */
  result?: FolderResult;
  locked: boolean;
  onPick: (row: GoToRow) => void;
  /** The one item of a folder row's long-press menu. A list that does not pass it gives the folder rows no menu. */
  folderMenu?: { label: string; icon: SFSymbol; onPress: (row: FolderRow) => void };
  /** Whether the row's Session is opening now, from a tap on it: the row shows a spinner. */
  opening?: (row: GoToRow) => boolean;
}) {
  const secondaryText = [font({ textStyle: 'subheadline' }), foregroundColor(palette.secondaryLabel)];
  const nothing = (listed ?? rows.length) === 0 && !reading.isPending && !reading.failed;
  return (
    <>
      {goToListDraws(rows.length, listed, reading) ? <Section
        header={group ? <GoToHeader group={group} palette={palette} /> : undefined}
        modifiers={[listRowBackground(palette.rowSurface), DENSE_ROW_TEXT]}>
        {rows.map((row, index) => {
          const face = rowFace(row, now);
          const path = row.kind === 'path' ? row.path.directory : row.kind === 'typed' ? row.directory : null;
          const status = result?.directory === path ? result : undefined;
          const line = (
            <Button
              key={goToRowKey(row)}
              onPress={status ? status.onPress : () => onPick(row)}
              modifiers={[buttonStyle('plain'), disabled(status ? !status.onPress : locked), opacity(dimSessions && row.kind === 'session' ? 0.5 : 1), accessibilityLabel(status?.text ?? face.name)]}>
              <HStack spacing={12} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW]}>
                {opening?.(row) ? <ProgressView /> : <Image systemName={face.icon} size={20} color={palette.rowIcon} />}
                <VStack spacing={2} alignment="leading">
                  <Text modifiers={[font({ textStyle: 'body' }), lineLimit(1)]}>{status && !face.about ? status.text : face.title}</Text>
                  {face.about === '' ? null : (
                    <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(status?.color ?? palette.secondaryLabel), lineLimit(1)]}>
                      {status?.text ?? face.about}
                    </Text>
                  )}
                </VStack>
                <Spacer />
                {index === highlighted ? (
                  <Text modifiers={secondaryText}>↩</Text>
                ) : null}
              </HStack>
            </Button>
          );
          if (row.kind === 'session' || folderMenu === undefined) return line;
          return (
            <ContextMenu key={goToRowKey(row)}>
              <ContextMenu.Items>
                <Button
                  label={folderMenu.label}
                  systemImage={folderMenu.icon}
                  onPress={() => folderMenu.onPress(row)}
                  modifiers={[accessibilityLabel(folderMenu.label)]}
                />
              </ContextMenu.Items>
              <ContextMenu.Trigger>{line}</ContextMenu.Trigger>
            </ContextMenu>
          );
        })}
        {/* After the rows, so no row moves when it comes or goes. Not a Button: no tap and no highlight. */}
        {nothing ? (
          <Text modifiers={secondaryText}>Nothing matches.</Text>
        ) : null}
      </Section> : null}
    </>
  );
}

interface RowFace {
  icon: SFSymbol;
  title: string;
  about: string;
  /** What VoiceOver calls the row. */
  name: string;
}

function rowFace(row: GoToRow, now: Date): RowFace {
  switch (row.kind) {
    case 'session':
      return {
        icon: 'terminal.fill',
        title: row.name,
        about: row.topicLabel === null ? 'running' : `running · ${row.topicLabel}`,
        name: `Session ${row.name}`,
      };
    case 'path': {
      const { path } = row;
      const visited = path.lastVisit === null ? undefined : timeAgoFrom(path.lastVisit, now);
      const about = path.kind === 'worktree'
        ? ['worktree', path.worktree?.branch]
        : [path.directory, visited];
      return {
        icon: path.kind === 'worktree' ? 'arrow.triangle.branch' : 'folder',
        title: path.label,
        about: about.filter((part) => part != null).join(' · '),
        name: `Folder ${path.directory}`,
      };
    }
    case 'typed':
      return { icon: 'folder.badge.plus', title: `Use ${row.directory}`, about: '', name: `Folder ${row.directory}` };
  }
}
