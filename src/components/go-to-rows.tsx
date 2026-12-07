import type { Appearance } from '@/constants/app-theme';
import { GoToList } from '@/components/go-to-list';
import { HostGoToList } from '@/components/host-go-to-list';
import { MoreRows } from '@/components/more-rows';
import { noticesOf, hostReadNotice, hostWriteNotice, type ScreenNotice } from '@/domain/screen-notice';
import type { GoTo } from '@/hooks/use-go-to';
import { limitRows } from '@/hooks/use-row-budget';
import { useSince } from '@/hooks/use-since';
import { cardKey } from '@/topics/board-card';
import type { ColorAppearance } from '@/topics/tag-color';

/**
 * The Screen Notices of a Go to: its pick's Host Write and its list's Host Read.
 * With `hostProblemShown`, a read that met the Host Problem says nothing.
 */
export function useGoToNotices(go: GoTo, hostProblemShown: boolean): ScreenNotice[] {
  const { read, pick } = go;
  // The first read, before the Topics come, has no ask of its own to count from.
  const waitingSince = useSince(go.waits);
  const pendingSince = read.pendingSince ?? (go.waits ? waitingSince : null);
  return noticesOf(
    hostWriteNotice({
      key: 'go-to-write',
      write: pick.write,
      words: {
        host: pick.hostName,
        sending: `Creating ${pick.picked?.name ?? 'a Session'}`,
        attaching: pick.picked ? `Opening ${pick.picked.name}` : undefined,
        mayHaveHappened: 'The Session may exist.',
      },
      onRetry: pick.retry,
      onCheck: pick.check,
      onClose: pick.dismiss,
    }),
    hostReadNotice({
      key: 'go-to-read',
      read: { pendingSince, error: read.error, retry: read.retry },
      doing: go.ranked ? 'Reading Go to' : 'Reading folders',
      hostProblemShown,
    }),
  );
}

/** The rows of one Go to, as Form Sections: the Host's rows and the phone's own. Notices: `useGoToNotices`. */
export function GoToRows({ go, palette, appearance }: {
  go: GoTo; palette: Appearance; appearance: ColorAppearance;
}) {
  const { rows, read, hostEntry, budget } = go;
  return (
    <>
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
