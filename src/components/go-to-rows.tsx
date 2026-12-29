import { Button, Section, Text } from '@expo/ui/swift-ui';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { Appearance } from '@/constants/app-theme';
import { GoToHeader, GoToList, goToListDraws, type GoToGroup } from '@/components/go-to-list';
import { accessibilityLabel, buttonStyle, font, foregroundColor, lineLimit } from '@expo/ui/swift-ui/modifiers';
import { PlatformColor } from 'react-native';

import { systemClock, type Timer } from '@/lib/clock';
import { HostGoToList, type PathActions } from '@/components/host-go-to-list';
import { MoreRows } from '@/components/more-rows';
import type { GoTo } from '@/hooks/use-go-to';
import { limitRows } from '@/hooks/use-row-budget';
import { cardKey } from '@/topics/board-card';

export function useCopyPath() {
  const [result, setResult] = useState<{ path: string; ok: boolean } | null>(null);
  const last = useRef(0);
  const timer = useRef<Timer | null>(null);
  useEffect(() => () => {
    last.current++;
    systemClock.cancel(timer.current);
  }, []);
  const copy = useCallback(async (path: string) => {
    const attempt = ++last.current;
    const ok = await Clipboard.setStringAsync(path).catch(() => false);
    if (attempt !== last.current) return;
    systemClock.cancel(timer.current);
    setResult({ path, ok });
    timer.current = systemClock.after(4000, () => setResult(null));
  }, []);
  return { copy, result };
}

function folderResult({ pick }: GoTo, palette: Appearance) {
  const { write, picked } = pick;
  if (!picked || write.kind === 'idle') return undefined;
  const directory = picked.directory;
  if (write.kind === 'running') return {
    directory,
    text: write.step === 'checking' ? 'Checking…' : write.step === 'attaching' ? 'Opening…' : 'Creating…',
    color: PlatformColor('systemOrange'),
    onPress: undefined,
  };
  return {
    directory,
    text: write.kind === 'unsure' ? 'May exist · Check' : write.reason + ' · Try again',
    color: palette.destructive,
    onPress: write.kind === 'unsure' ? pick.check : pick.retry,
  };
}

function useReadStatus(go: GoTo, palette: Appearance) {
  const { read, query } = go;
  const [retrying, setRetrying] = useState(false);
  const [slow, setSlow] = useState(false);
  const minimum = useRef<Timer | null>(null);
  const pending = read.isPending || go.waits;
  useEffect(() => {
    if (!pending) return;
    const timer = systemClock.after(8000, () => setSlow(true));
    return () => { systemClock.cancel(timer); setSlow(false); };
  }, [pending, query]);
  useEffect(() => () => {
    systemClock.cancel(minimum.current);
    minimum.current = null;
    setRetrying(false);
  }, [query]);
  const retry = () => {
    if (minimum.current !== null || pending) return;
    setRetrying(true);
    minimum.current = systemClock.after(1000, () => {
      minimum.current = null;
      setRetrying(false);
    });
    read.retry();
  };
  const line = [font({ textStyle: 'footnote' }), lineLimit(1)];
  if (pending || retrying) {
    const words = slow ? 'Still trying…' : retrying || read.error ? 'Trying again…'
      : go.ranked ? 'Reading Go to…' : 'Reading folders…';
    return <Text modifiers={[...line, foregroundColor(PlatformColor('systemOrange'))]}>{words}</Text>;
  }
  if (!read.error) return null;
  const label = 'Not updated · Try again';
  return (
    <Button label={label} onPress={retry}
      modifiers={[...line, buttonStyle('plain'), foregroundColor(palette.destructive), accessibilityLabel(label)]} />
  );
}

/**
 * The rows of one Go to, as Form Sections: the Host's rows and the phone's own.
 * With `highlightShown` false no row is highlighted: on Home, only the group that has the List Keys shows one.
 */
export function GoToRows({ go, palette, paths, highlightShown = true, group: hostGroup }: {
  go: GoTo; palette: Appearance; paths: PathActions; highlightShown?: boolean;
  /** On Home, the Host's header. It goes on the first Section the rows draw, so no Section stands empty under it. */
  group?: GoToGroup;
}) {
  const { read, hostEntry, budget } = go;
  const group = { ...(hostGroup ?? { title: 'Go to', label: 'Go to' }), status: useReadStatus(go, palette) };
  const result = folderResult(go, palette);
  const rows = highlightShown ? go.rows : { ...go.rows, onShow: -1 };
  const ranked = limitRows(rows.ranked, budget.budget);
  const local = rows.local.slice(0, Math.max(budget.budget - rows.rankedCount, 0));
  const reading = { isPending: read.isPending, failed: read.error !== null };
  const localDraws = goToListDraws(local.length, rows.total, reading);
  // Before any row comes, the header stands alone in a Section of its own.
  const headerOnly = ranked.length === 0 && !localDraws;
  return (
    <>
      {headerOnly ? (
        <Section header={<GoToHeader group={group} palette={palette} />}>
          {null}
        </Section>
      ) : null}
      <HostGoToList result={result} dimTopics={go.dimTopics} dimSessions={go.dimSessions} sections={ranked} group={ranked.length > 0 ? group : undefined} palette={palette} locked={go.locked} onPick={go.pickRow} onWake={go.wakeRow} paths={paths} highlighted={rows.onShow}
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
        result={result}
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
