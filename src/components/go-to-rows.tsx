import { Section } from '@expo/ui/swift-ui';
import * as Clipboard from 'expo-clipboard';
import { useCallback } from 'react';

import type { Appearance } from '@/constants/app-theme';
import { GoToList, goToListDraws, type GoToGroup } from '@/components/go-to-list';
import { SectionHeader } from '@/components/section-header';
import { HostGoToList, type PathActions } from '@/components/host-go-to-list';
import { MoreRows } from '@/components/more-rows';
import { hostReadNotice, hostWriteNotice, type ScreenNotice } from '@/domain/screen-notice';
import type { GoTo } from '@/hooks/use-go-to';
import { useRaisedNotices } from '@/hooks/use-raised-notices';
import { describeError } from '@/lib/describe-error';
import { limitRows } from '@/hooks/use-row-budget';
import { cardKey } from '@/topics/board-card';

/**
 * The Screen Notices of a Go to: its pick's Host Write and its list's Host
 * Read. The list needs its read, so a failed read is a Blocker. With
 * `hostProblemShown`, a read that met the Host Problem says nothing.
 */
export function useGoToNotices(go: GoTo, { hostProblemShown }: { hostProblemShown: boolean }): { write: ScreenNotice | null; read: ScreenNotice | null; entry: ScreenNotice[] } {
  const { read, pick } = go;
  return {
    // A pick that failed to open: an Event with Try again.
    entry: go.hostEntry.notices,
    write: hostWriteNotice('go-to-write', pick, {
      sending: `Creating ${pick.picked?.name ?? 'a Session'}`,
      attaching: pick.picked ? `Opening ${pick.picked.name}` : undefined,
      mayHaveHappened: 'The Session may exist.',
      onRetry: pick.retry,
      onCheck: pick.check,
    }),
    read: hostReadNotice({
      key: 'go-to-read',
      // The first read, before the Topics come, has no ask of its own.
      read: { isPending: read.isPending || go.waits, error: read.error, retry: read.retry },
      doing: go.ranked ? 'Reading Go to' : 'Reading folders',
      failure: 'blocker',
      hostProblemShown,
    }),
  };
}

/**
 * Copy Path of a Go to row: the path on the clipboard, then a Note. A failure
 * is an Event. `key` names the source of the notices, one for each Go to on a
 * screen.
 */
export function useCopyPath(key: string): { copy: (path: string) => void; notices: ScreenNotice[] } {
  const { raise, notices } = useRaisedNotices(key);
  const copy = useCallback((path: string) => {
    void Clipboard.setStringAsync(path).then(
      () => raise.tell('Path copied'),
      (error: unknown) => raise.fail({ title: 'Could not copy the path', reason: describeError(error) }),
    );
  }, [raise]);
  return { copy, notices };
}

/**
 * The rows of one Go to, as Form Sections: the Host's rows and the phone's own. Notices: `useGoToNotices`.
 * With `highlightShown` false no row is highlighted: on Home, only the group that has the List Keys shows one.
 */
export function GoToRows({ go, palette, paths, highlightShown = true, group }: {
  go: GoTo; palette: Appearance; paths: PathActions; highlightShown?: boolean;
  /** On Home, the Host's header. It goes on the first Section the rows draw, so no Section stands empty under it. */
  group?: GoToGroup;
}) {
  const { read, hostEntry, budget } = go;
  const rows = highlightShown ? go.rows : { ...go.rows, onShow: -1 };
  const ranked = limitRows(rows.ranked, budget.budget);
  const local = rows.local.slice(0, Math.max(budget.budget - rows.rankedCount, 0));
  const reading = { isPending: read.isPending, failed: read.error !== null };
  const localDraws = goToListDraws(local.length, rows.total, reading);
  // Before any row comes, the header stands alone in a Section of its own.
  const headerOnly = group && ranked.length === 0 && !localDraws;
  return (
    <>
      {headerOnly ? (
        <Section header={<SectionHeader palette={palette} label={group.label}>{group.title}</SectionHeader>}>
          {null}
        </Section>
      ) : null}
      <HostGoToList dimTopics={go.dimTopics} dimSessions={go.dimSessions} sections={ranked} group={ranked.length > 0 ? group : undefined} palette={palette} locked={go.locked} onPick={go.pickRow} onWake={go.wakeRow} paths={paths} highlighted={rows.onShow}
        opening={(row) => {
          const t = row.target;
          if ('session' in t) return hostEntry.busySession === t.session.name;
          if ('topic' in t) return hostEntry.busyCard === t.topic.id;
          if ('settled' in t) return hostEntry.busyCard === t.settled.id;
          if ('board_session' in t) return hostEntry.busyCard === cardKey({ kind: 'dormant-session', id: t.board_session.id });
          return false;
        }} />
      <GoToList
        dimSessions={go.dimSessions}
        listed={rows.total}
        rows={local}
        group={ranked.length === 0 ? group : undefined}
        highlighted={rows.onShow - rows.rankedCount}
        reading={reading}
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
