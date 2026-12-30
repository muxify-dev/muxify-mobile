import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Form, Host, Section, TextField, useNativeState } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  autocorrectionDisabled,
  background,
  environment,
  listRowBackground,
  onSubmit,
  scrollContentBackground,
  submitLabel,
  textInputAutocapitalization,
  tint,
} from '@expo/ui/swift-ui/modifiers';

import { FieldError } from '@/components/field-error';
import { GoToList, type FolderRow } from '@/components/go-to-list';
import { HostRow } from '@/components/host-row';
import { NoticeLayer } from '@/components/notice-layer';
import { SheetWrite } from '@/components/sheet-write';
import { holds } from '@/domain/pending-action';
import { hostReadNotice, hostWriteNotice, noticesOf } from '@/domain/screen-notice';
import { SectionHeader } from '@/components/section-header';
import { goToRows, type RankedPaths } from '@/domain/go-to';
import { rankedPaths, useGoToPaths } from '@/hooks/use-go-to-paths';
import { sheetShown } from '@/hooks/use-host-write';
import { useSheetWrite } from '@/hooks/use-sheet-write';
import { useScreenKeyboardShortcuts } from '@/keyboard/key-commands';
import { useSettings } from '@/settings/settings-context';
import { deviceHostStore } from '@/storage/device-store';
import { enabledHosts, type Host as HostRecord } from '@/storage/records';
import { topicSeedParam } from '@/topics/topic-detail';
import { useOpenSession } from '@/tmux/attach-context';
import { folderSessionName } from '@/topics/add-session';
import type { TopicId } from '@/topics/environment';
import { local, refuse, then } from '@/topics/ask';
import { addSession, topicRead } from '@/topics/host-writes';
import { checkTitle, saveTitle } from '@/topics/save-topic-title';
import type { TopicDetail } from '@/topics/topic-detail';
import { recordVisit } from '@/topics/visit';
import { systemClock } from '@/lib/clock';

/**
 * Where the sheet is. `title`: the user gives the Topic a title.
 * `add-session`: the Host has the Empty Topic, and the user picks the folder
 * of its first Session. `made` is the Session the Host made, when the Attach
 * to it failed: a second try attaches and sends no second write.
 */
type Step =
  | { step: 'title'; hostId: string; created: ReadonlyMap<string, TopicId> }
  | { step: 'add-session'; hostId: string; topic: TopicDetail; made: string | null };

/** What the user asked for in the second step, so that Retry sends the same. */
interface Addition {
  query: string;
  folder: string;
  /** In a new Worktree of the folder. */
  worktree: boolean;
}

/**
 * New Topic, as ⌘N on the Mac: a title, then a Session Path. The first step
 * makes an Empty Topic on the Host. The same sheet then lists the Host's
 * Session Paths, and a pick adds a Session there and opens it. Add later
 * leaves the Empty Topic on the Host.
 *
 * The first step has the Host row, which starts on the Host that the sheet
 * was opened for. The second step has none: the Topic is on its Host.
 */
export default function NewTopicScreen() {
  const router = useRouter();
  const { hostId: openedFor, draft } = useLocalSearchParams<{ hostId: string; /** The title that was sent and refused, from Edit again. */ draft?: string }>();
  const { appearance, palette } = useSettings();
  const openSession = useOpenSession();
  const [step, setStep] = useState<Step>({ step: 'title', hostId: openedFor, created: new Map() });
  const { hostId } = step;
  const [hosts, setHosts] = useState<HostRecord[]>([]);
  useEffect(() => {
    let current = true;
    void deviceHostStore().load().then((records) => {
      // A Host that is hidden on Home is there when the sheet was opened for it.
      if (current) setHosts(enabledHosts(records).filter((host) => host.hidden !== true || host.id === openedFor));
    });
    return () => {
      current = false;
    };
  }, [openedFor]);
  const hostWrite = useSheetWrite(hostId);
  const { state, start, check } = hostWrite;
  const locked = holds(state);

  const madeTopic = step.step === 'title' ? step.created.get(hostId) ?? null : null;
  const [sent, setSent] = useState({ hostId, title: '', topic: madeTopic });
  const title = useNativeState(draft ?? '');
  const [titleError, setTitleError] = useState<string | undefined>();

  const folder = useNativeState('');
  const [query, setQuery] = useState('');
  const [highlighted, setHighlighted] = useState(0);
  const [listedAt] = useState(() => new Date(systemClock.now()));
  const adding = step.step === 'add-session';
  const folders = useGoToPaths(hostId, true);
  const { ask } = folders;
  // Read when the sheet opens, so the list is there when the title is sent.
  useEffect(() => ask(''), [ask]);
  const rowsOf = (paths: RankedPaths) => adding ? goToRows({ query, mode: 'paths', sessions: [], paths, recent: [] }) : [];
  const rows = rowsOf(rankedPaths(folders));
  const onShow = Math.min(highlighted, Math.max(rows.length - 1, 0));
  /** The title stays. What the first Host said of it, and the folders of that Host, go. */
  const pickHost = (next: string) => {
    if (step.step !== 'title' || next === hostId) return;
    if (!hostWrite.busy()) hostWrite.dismiss();
    folders.forget();
    setStep({ ...step, hostId: next });
  };
  // The last add, for Retry.
  const [added, setAdded] = useState<Addition | null>(null);

  const toAddSession = (topic: TopicId | undefined, label: string, host: string) => {
    if (topic === undefined) return;
    const edited = title.value.trim() !== label;
    setStep((current) => {
      if (current.step !== 'title') return current;
      if (edited || current.hostId !== host) {
        return { ...current, created: new Map(current.created).set(host, topic) };
      }
      return { step: 'add-session', hostId: host, topic: { id: topic, label, note: null, state: 'empty', sessions: [], agentPanes: [] }, made: null };
    });
  };

  const create = () => {
    if (locked || hostWrite.busy() || step.step !== 'title') return;
    const wanted = title.value.trim();
    if (wanted === '') {
      setTitleError('Give the Topic a title.');
      return;
    }
    setTitleError(undefined);
    setSent({ hostId, title: wanted, topic: madeTopic });
    void start(
      saveTitle(madeTopic, wanted),
      sheetShown(
        { host: hostWrite.hostName, sending: `Creating ${wanted}`, mayHaveHappened: 'The Topic may exist.', done: `Created ${wanted}`, failed: 'Could not create the Topic' },
        () => router.push({ pathname: '/new-topic', params: { hostId, draft: wanted } }),
      ),
    ).then((topic) => toAddSession(topic, wanted, hostId));
  };

  const checkCreated = () => {
    void check(checkTitle(sent.topic, sent.title)).then((topic) => toAddSession(topic, sent.title, sent.hostId));
  };

  const attach = (topic: TopicDetail, session: string, submitted: string, host: HostRecord | undefined, visited?: string) => local('attaching', async ({ gone }) => {
    setStep({ step: 'add-session', hostId, topic, made: session });
    // A sheet that you left opens nothing: its end is an Event.
    if (gone() || folder.value !== submitted) return true as const;
    await openSession({ hostId, destination: { sessionName: session, topic: { id: topic.id, seed: topic } }, keyboard: 'up' });
    if (host !== undefined && visited !== undefined) recordVisit(host, visited);
    return true as const;
  });
  const opened = (submitted: string) => (done: true | undefined) => { if (done && folder.value === submitted) router.dismissTo('/terminal'); };

  /** What a Session added to the Topic shows, and tells once the sheet is gone. Edit again picks a folder in the Topic again. */
  const addShown = (topic: TopicDetail) => sheetShown(
    { host: hostWrite.hostName, sending: `Creating a Session in ${topic.label}`, mayHaveHappened: 'The Session may exist.', done: `Added a Session to ${topic.label}`, failed: 'Could not add a Session' },
    () => router.push({ pathname: '/topic-add-session', params: { hostId, topicId: topic.id, seed: topicSeedParam(topic) } }),
  );

  const add = (addition: Addition) => {
    if (locked || hostWrite.busy() || step.step !== 'add-session') return;
    const { topic, made } = step;
    if (made !== null) {
      void start(attach(topic, made, addition.query, undefined), addShown(topic)).then(opened(addition.query));
      return;
    }
    setAdded(addition);
    const row = folders.data?.find((candidate) => candidate.directory === addition.folder);
    const folder = { directory: addition.folder, worktree: row?.worktree ?? null, name: row?.name };
    // The Topic is new, so no Session of it has the name of the folder's Session Path. A new
    // Worktree's Session takes its name from the branch, which only the Host knows.
    const chosenName = addition.worktree ? undefined : row?.name ?? folderSessionName(addition.folder);
    void start(
      then(
        addSession(topic.id, folder, { newWorktree: addition.worktree, chosenName }, JSON.stringify([addition.folder, addition.worktree])),
        (result, host) => attach(topic, result.session, addition.query, host, addition.folder),
      ),
      addShown(topic),
    ).then(opened(addition.query));
  };
  const addAt = (row: FolderRow | undefined, worktree: boolean) => {
    if (row === undefined || locked) return;
    add({ query: folder.value, folder: row.kind === 'path' ? row.path.directory : row.directory, worktree });
  };
  const retryAdd = () => {
    if (!added || step.step !== 'add-session') return;
    if (!step.made && added.query !== folder.value) addAt(pathRow(rows[onShow]), false);
    else add({ ...added, query: folder.value });
  };

  const checkAdded = () => {
    if (!added || step.step !== 'add-session') return;
    const { topic } = step;
    void check(then(topicRead(topic.id), (detail, host) => {
      const [session] = detail.sessions;
      return session ? attach(topic, session.name, added.query, host) : refuse(`${topic.label} has no Session on ${host.displayName}. Pick the folder again to add it.`);
    })).then(opened(added.query));
  };

  const close = () => router.back();

  useScreenKeyboardShortcuts(adding && !locked ? {
    'list-up': () => setHighlighted(Math.max(onShow - 1, 0)),
    'list-down': () => setHighlighted(Math.min(onShow + 1, rows.length - 1)),
    'list-pick': () => addAt(pathRow(rows[onShow]), false),
    'list-worktree': () => addAt(pathRow(rows[onShow]), true),
    'list-close': close,
  } : {});

  const notices = noticesOf(
    step.step === 'title'
      ? state.kind === 'failed' && hostWriteNotice('new-topic-write', hostWrite, {
          sending: `Creating ${title.value.trim()}`,
          mayHaveHappened: 'The Topic may exist.',
          onRetry: create,
          onCheck: checkCreated,
        })
      : state.kind === 'failed' && hostWriteNotice('new-topic-write', hostWrite, {
          sending: `Creating a Session in ${step.topic.label}`,
          attaching: step.made === null ? undefined : `Opening ${step.made}`,
          mayHaveHappened: 'The Session may exist.',
          onRetry: retryAdd,
          retryLabel: step.made === null ? 'Retry' : 'Retry Attach',
          onCheck: checkAdded,
        }),
    step.step === 'title' ? false : hostReadNotice({ key: 'new-topic-folders', read: folders, doing: 'Reading folders', failure: 'blocker' }),
  );

  const form = [
    environment('colorScheme', appearance),
    scrollContentBackground('hidden'),
    background(palette.background),
    tint(palette.controlAccent),
  ];

  return (
    <View style={styles.fill}>
      <SheetWrite
        action={state}
        edited={adding ? query !== added?.query : title.value.trim() !== sent.title || hostId !== sent.hostId}
        onCheck={adding ? checkAdded : checkCreated}
        title={step.step === 'title' ? 'New Topic' : step.topic.label}
        cancel={{ label: adding && step.made === null ? 'Add later' : 'Cancel', onPress: close }}
        save={step.step === 'title'
          ? { label: madeTopic ? 'Save' : 'Create', onPress: create }
          : step.made === null && !locked && state.kind !== 'failed' ? undefined
            : { label: step.made === null ? 'Add' : state.kind === 'done' ? 'Open Session' : 'Retry Attach', onPress: retryAdd }}
      >
        <NoticeLayer notices={notices}>
          <Host style={styles.fill} matchContents={false}>
            {step.step === 'title' ? (
              <Form modifiers={form}>
                <HostRow hosts={hosts} picked={hostId} onPick={pickHost} palette={palette} />
                <Section
                  header={<SectionHeader palette={palette}>Title</SectionHeader>}
                  modifiers={[listRowBackground(palette.rowSurface)]}>
                  <TextField
                    text={title} onTextChange={() => { if (state.kind === 'failed') hostWrite.dismiss(); }}
                    autoFocus
                    placeholder="Fix login"
                    modifiers={[accessibilityLabel('Topic title'), submitLabel('next'), onSubmit(create)]}
                  />
                  <FieldError reserved error={titleError} palette={palette} />
                </Section>
              </Form>
            ) : (
              <Form modifiers={form}>
                <Section
                  header={<SectionHeader palette={palette}>Add a Session</SectionHeader>}
                  modifiers={[listRowBackground(palette.rowSurface)]}>
                  <TextField
                    text={folder}
                    autoFocus
                    onTextChange={(value) => {
                      setQuery(value);
                      setHighlighted(0);
                      ask(value);
                    }}
                    placeholder="Search folders or type a path"
                    modifiers={[
                      accessibilityLabel('Search folders'),
                      textInputAutocapitalization('never'),
                      autocorrectionDisabled(),
                      submitLabel('go'),
                      onSubmit(() => {
                        // Return picks the best match for the text typed, so it waits for the read of that text.
                        if (folders.isPending && onShow === 0) folders.whenAnswered((found) => addAt(pathRow(rowsOf({ query: query.trim(), rows: found })[0]), false));
                        else addAt(pathRow(rows[onShow]), false);
                      }),
                    ]}
                  />
                </Section>
                <GoToList
                  rows={rows}
                  highlighted={onShow}
                  reading={{ isPending: folders.isPending, failed: folders.error !== null }}
                  palette={palette}
                  now={listedAt}
                  locked={locked || step.made !== null}
                  onPick={(row) => addAt(pathRow(row), false)}
                  folderMenu={{ label: 'In a new Worktree', icon: 'arrow.triangle.branch', onPress: (row) => addAt(row, true) }}
                />
              </Form>
            )}
          </Host>
        </NoticeLayer>
      </SheetWrite>
    </View>
  );
}

/** The list of this sheet has no running Session, so every row is a folder. */
function pathRow(row: ReturnType<typeof goToRows>[number] | undefined): FolderRow | undefined {
  return row?.kind === 'session' ? undefined : row;
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
