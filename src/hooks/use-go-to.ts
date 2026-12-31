import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  folderOpening,
  goToRows,
  matchingSections,
  savedTopics,
  pathOpening,
  typedFolderRows,
  type GoToMode,
  type GoToRow,
  type PathOpening,
  type RankedPaths,
} from '@/domain/go-to';
import { touches } from '@/domain/outage';
import { runningSessions } from '@/domain/host-screen';
import { systemClock } from '@/lib/clock';
import type { FolderRow } from '@/components/go-to-list';
import type { KeyboardHandlers } from '@/keyboard/key-commands';
import type { Host, PlaceTab, RecentSession } from '@/storage/records';
import type { HostGoToRow } from '@/topics/go-to-answer';
import { lastSnapshot, topicsDimmed } from '@/topics/host-topics';
import { recordVisit } from '@/topics/visit';
import type { Wake } from '@/topics/wake-topic';

import { rankedPaths, useGoToPaths, useHostGoTo } from './use-go-to-paths';
import { useGoToPick } from './use-go-to-pick';
import { useHostEntry } from './use-host-entry';
import type { useHostListing } from './use-host-listing';
import { useRowBudget } from './use-row-budget';

/** What the hook needs of the field that takes the text: the Host Screen's bar field, or the Go to sheet's. */
export interface GoToField {
  /** Ends the field's own search, as a pick does before the screen goes on. */
  end: () => void;
}

/**
 * The state and the picks of one Go to, for a screen that draws its own
 * field: the Host Screen's bar and the Go to sheet (ADR 0059). The screen
 * sends in the field's focus (`open`), its text (`change`) and its Return
 * (`submit`), draws `GoToRows` from what this returns, and adds the Escape
 * List Key, which closes its own way.
 *
 * `field` and `onEntered` must keep their identity between renders. A pick
 * that opens a Session or Topic calls `onEntered` with the Tab of the Place
 * the Attach went back to, when it has one.
 */
export function useGoTo({ hostId, host, recent, hostListing, attachedSession, field, onEntered }: {
  hostId: string;
  host: Host | undefined;
  recent: RecentSession[];
  hostListing: Pick<ReturnType<typeof useHostListing>, 'listing' | 'topics' | 'sessionsOnly' | 'hostRanksGoTo' | 'problem' | 'outage'>;
  attachedSession: string | undefined;
  field: GoToField;
  onEntered: (tab: PlaceTab | null) => void;
}) {
  const { listing, topics, sessionsOnly, hostRanksGoTo, problem, outage } = hostListing;
  // A Host Server serves Go to. Without it, New Session is in the Options
  // menu, and in Sessions only there is no New Topic.
  const snapshot = lastSnapshot(topics);
  const hasGoTo = !sessionsOnly && snapshot !== null;
  // Every Host Server serves Go to, so a Go to opened before the Topics come reads once the Host is ready.
  const waits = !hasGoTo && problem === null;

  // Null while the field does not have the keys.
  const [mode, setMode] = useState<GoToMode | null>(null);
  const [query, setQuery] = useState('');
  const [highlighted, setHighlighted] = useState(0);
  // Frozen: "2 hr ago" must not change under the user's thumb.
  const [listedAt] = useState(() => new Date(systemClock.now()));
  const ranked = hostRanksGoTo && mode !== 'paths';
  const folders = useGoToPaths(hostId, hasGoTo);
  const hostList = useHostGoTo(hostId, hasGoTo && hostRanksGoTo, attachedSession);
  const readFor = (wanted: GoToMode) => (hostRanksGoTo && wanted !== 'paths' ? hostList : folders);
  const read = ranked ? hostList : folders;
  const { ask } = read;
  const { forget: forgetFolders } = folders;
  const { forget: forgetHostList } = hostList;
  // The text in the field. A keystroke asks from its own handler.
  const typed = useRef('');
  // The mode of the open Go to, at once: a focus that follows a tap on New
  // Session at a folder must not open Go to a second time.
  const openMode = useRef<GoToMode | null>(null);
  // The `ask` that answers what is on screen. A new question while Go to is
  // open (the Session) asks again from the render that changes it.
  const askedWith = useRef(ask);
  useEffect(() => {
    if (openMode.current === null || askedWith.current === ask) return;
    askedWith.current = ask;
    ask(typed.current);
  }, [ask, setQuery, setHighlighted]);

  // The focus can come some renders after the sheet's first one, and the sheet
  // then calls the first render's `open`, which did not know yet what the Host serves.
  const readNow = useRef(readFor);
  useEffect(() => {
    readNow.current = readFor;
  });
  // Each open of Go to is a new search: it opens with no rows, and asks now.
  const open = (wanted: GoToMode) => {
    if (openMode.current !== null) return;
    openMode.current = wanted;
    setMode(wanted);
    const reading = readNow.current(wanted);
    askedWith.current = reading.ask;
    reading.ask('');
  };
  const cancelEntry = useRef<() => void>(undefined);
  const reset = useCallback(() => {
    cancelEntry.current?.();
    openMode.current = null;
    forgetFolders();
    forgetHostList();
    setMode(null);
    setQuery('');
    typed.current = '';
    setHighlighted(0);
  }, [forgetFolders, forgetHostList, setQuery, setHighlighted]);
  useFocusEffect(useCallback(() => reset, [reset]));
  // The field's own Cancel button calls `reset` alone: it has already ended
  // the search, and a second cancelSearch leaves the field deaf to the next tap.
  const close = useCallback(() => {
    field.end();
    reset();
  }, [field, reset]);
  const entered = useCallback((tab: PlaceTab | null) => {
    close();
    onEntered(tab);
  }, [close, onEntered]);
  const hostEntry = useHostEntry(hostId, entered);
  useEffect(() => { cancelEntry.current = hostEntry.cancel; }, [hostEntry.cancel]);
  const pick = useGoToPick(hostId, useCallback(() => entered(null), [entered]));

  const sessions = useMemo(() => runningSessions(listing, topics) ?? [], [listing, topics]);
  const sessionNames = sessions.map((session) => session.name);
  // The last answer stays on screen while the next one is on its way, so the rows do not blink on each keystroke.
  const dimTopics = topicsDimmed(topics);
  // A new keystroke clears the error. Only a Go to answer, including an
  // empty one, replaces the Board rows already on screen for this search.
  const [keepingBoard, setKeepingBoard] = useState(false);
  const fromBoard = mode === 'all' && snapshot !== null && (ranked
    ? hostList.data === undefined && (keepingBoard || dimTopics || read.error !== null)
    : dimTopics);
  if (keepingBoard !== fromBoard) setKeepingBoard(fromBoard);
  const rankedSections = fromBoard ? matchingSections(savedTopics(snapshot), query)
    : mode === null || !ranked || !hostList.data ? []
    : hostList.dataKey === query.trim() ? hostList.data : matchingSections(hostList.data, query);
  const rankedRows = rankedSections.flatMap((section) => section.rows);
  const localRowsOf = (paths: RankedPaths) => mode === null ? [] : ranked && !fromBoard ? typedFolderRows(query) : goToRows({
    query,
    mode,
    sessions: sessions.map(({ name, topicLabel }) => ({ name, topicLabel: topicLabel ?? null })),
    paths,
    recent,
  });
  const localRows = localRowsOf(rankedPaths(folders));
  const rows = [...rankedRows, ...localRows];
  const budget = useRowBudget(rows.length, mode !== null);
  const onShow = Math.min(highlighted, Math.max(rows.length - 1, 0));

  const locked = pick.write.kind === 'running';
  const openPath = (opening: PathOpening) => {
    if (locked) return;
    if (opening.kind === 'new') {
      hostEntry.cancel?.();
      pick.make(opening);
      return;
    }
    if (host) recordVisit(host, opening.directory);
    hostEntry.openSession(opening.session);
  };
  const openFolder = (row: FolderRow, another: boolean) =>
    openPath(pathOpening(row, sessionNames, another || mode === 'paths'));

  /** Wakes the Dormant Board Session of a Host row. A row of any other target has nothing to wake. */
  const wakeRow = (row: HostGoToRow, wake: Wake) => {
    if (locked || !('board_session' in row.target)) return;
    hostEntry.wakeSession(row.target.board_session.id, wake);
  };
  const pickRow = (row: GoToRow | HostGoToRow | undefined, another = false) => {
    if (row === undefined || locked) return;
    if ('target' in row) {
      const t = row.target;
      if (another && !('session_path' in t)) return;
      if ('session' in t) hostEntry.openSession(t.session.name);
      else if ('session_path' in t) openPath(folderOpening(t.session_path.directory, t.session_path.name, sessionNames, another));
      else if ('settled' in t) hostEntry.reopenSettled(t.settled.id);
      else if ('board_session' in t) wakeRow(row, 'reopen');
      else hostEntry.openTopic({ ...t.topic, label: row.title.text, note: null, sessions: [], agentPanes: [] });
      return;
    }
    if (row.kind === 'session') hostEntry.openSession(row.name);
    else openFolder(row, another);
  };
  // Return means the best match for what the user typed. While the read for
  // it runs, the rows on screen answer older text, so Return waits for the
  // answer and picks its first row. A row chosen with the List Keys is the
  // user's own pick, so it opens at once.
  const pickHighlighted = () => {
    if (!read.isPending || onShow > 0) pickRow(rows[onShow]);
    else if (ranked) hostList.whenAnswered((sections) => pickRow(sections.flatMap((section) => section.rows)[0] ?? typedFolderRows(query)[0]));
    else folders.whenAnswered((found) => pickRow(localRowsOf({ query: query.trim(), rows: found })[0]));
  };

  const change = useCallback((text: string) => {
    // iOS empties a search field after its Cancel. That is not a search: Go to is closed.
    if (openMode.current === null) return;
    setQuery(text);
    typed.current = text;
    setHighlighted(0);
    ask(text);
  }, [ask, setQuery, setHighlighted]);
  // Return on the software keyboard. A hardware Return is the List Key, which the app takes before the field.
  const submitting = useRef(() => {});
  useEffect(() => {
    submitting.current = pickHighlighted;
  });
  const submit = useCallback(() => submitting.current(), []);

  // The List Keys, while Go to is open. The screen adds the Escape that closes it.
  const keys: KeyboardHandlers = mode === null ? {} : {
    'list-up': () => setHighlighted(Math.max(onShow - 1, 0)),
    'list-down': () => setHighlighted(Math.max(0, Math.min(onShow + 1, rows.length - 1))),
    'list-pick': pickHighlighted,
    'new-session-here': () => pickRow(rows[onShow], true),
  };

  return {
    query,
    /** Null while Go to is closed. */
    mode, hasGoTo, ranked, hostEntry, keys,
    dimTopics: outage ? touches(outage, { kind: 'topic', hostId, id: '' }) : read.error !== null || dimTopics,
    dimSessions: outage ? touches(outage, { kind: 'session', hostId, id: '' }) : listing.phase === 'failed',
    open, close, reset, change, submit,
    /** Highlights the row at this index, as the List Keys do: for a list of several Go tos, such as Home's, that moves the keys across them. */
    highlight: setHighlighted,
    // What `GoToRows` draws.
    rows: { ranked: rankedSections, rankedCount: rankedRows.length, local: localRows, total: rows.length, onShow },
    read, waits, budget, listedAt, locked, pick, pickRow, wakeRow, openFolder,
    sessionsOnly,
  };
}

export type GoTo = ReturnType<typeof useGoTo>;
