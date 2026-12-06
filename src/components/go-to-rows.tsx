import type { Appearance } from '@/constants/app-theme';
import { GoToList } from '@/components/go-to-list';
import { HostGoToList } from '@/components/host-go-to-list';
import { HostReadRow } from '@/components/host-read-row';
import { HostWriteRow } from '@/components/host-write-row';
import { MoreRows } from '@/components/more-rows';
import type { GoTo } from '@/hooks/use-go-to';
import { limitRows } from '@/hooks/use-row-budget';
import { cardKey } from '@/topics/board-card';
import type { ColorAppearance } from '@/topics/tag-color';

/**
 * The rows of one Go to, as Sections of the Form around them: the Host Write
 * of a pick that makes a Session, the read's own line, the Host's rows and the
 * phone's own rows. The Host Screen shows them in place of its tab, and the
 * Go to sheet shows them under its field.
 */
export function GoToRows({ go, palette, appearance, hostProblemShown }: {
  go: GoTo; palette: Appearance; appearance: ColorAppearance;
  /** The screen shows the Host Problem in its own place, with its own Try again. */
  hostProblemShown: boolean;
}) {
  const { rows, read, hostEntry, pick, budget } = go;
  return (
    <>
      <HostWriteRow
        write={pick.write}
        words={{
          host: pick.hostName,
          sending: `Creating ${pick.picked?.name ?? 'a Session'}`,
          attaching: pick.picked ? `Opening ${pick.picked.name}` : undefined,
          mayHaveHappened: 'The Session may exist.',
        }}
        palette={palette}
        onRetry={pick.retry}
        onCheck={pick.check}
      />
      <HostReadRow read={go.waits ? { ...read, isPending: true } : read} doing={go.ranked ? 'Reading Go to' : 'Reading folders'} palette={palette} hostProblemShown={hostProblemShown} />
      <HostGoToList sections={limitRows(rows.ranked, budget.budget)} tags={go.tags}
        appearance={appearance} palette={palette} locked={go.locked} onPick={go.pickRow} highlighted={rows.onShow}
        opening={(row) => {
          const t = row.target;
          if ('session' in t) return hostEntry.busySession === t.session.name;
          if ('topic' in t) return hostEntry.busyCard === t.topic.id;
          if ('settled' in t) return hostEntry.busyCard === t.settled.id;
          if ('board_session' in t) return hostEntry.busyCard === cardKey({ kind: 'dormant-session', id: t.board_session.id });
          return false;
        }} />
      <GoToList
        listed={rows.total}
        rows={rows.local.slice(0, Math.max(budget.budget - rows.rankedCount, 0))}
        highlighted={rows.onShow - rows.rankedCount}
        reading={{ isPending: read.isPending, failed: read.error !== null }}
        opening={(row) => row.kind === 'session' && hostEntry.busySession === row.name}
        palette={palette}
        now={go.listedAt}
        locked={go.locked}
        onPick={go.pickRow}
        folderMenu={go.mode === 'all' ? { label: 'New Session here', icon: 'plus', onPress: (row) => go.openFolder(row, true) } : undefined}
      />
      {budget.budget < rows.total ? <MoreRows onAppear={budget.more} palette={palette} /> : null}
    </>
  );
}
