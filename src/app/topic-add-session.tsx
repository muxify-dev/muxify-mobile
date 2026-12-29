import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, ContextMenu, Form, Host, HStack, Image, Section, Spacer, Text, TextField, useNativeState, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityAddTraits,
  accessibilityLabel,
  autocorrectionDisabled,
  background,
  disabled,
  environment,
  font,
  foregroundColor,
  lineLimit,
  listRowBackground,
  scrollContentBackground,
  textInputAutocapitalization,
  tint,
} from '@expo/ui/swift-ui/modifiers';

import { FieldError } from '@/components/field-error';
import { HostLine } from '@/components/host-line';
import { SectionHeader } from '@/components/section-header';
import { NoticeLayer } from '@/components/notice-layer';
import { SheetWrite } from '@/components/sheet-write';
import { holds } from '@/domain/pending-action';
import { hostWriteNotice, hostReadNotice, noticesOf } from '@/domain/screen-notice';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { useHostName } from '@/hooks/use-host-name';
import { useHostRead } from '@/hooks/use-host-read';
import { readFailed } from '@/ssh/host-call';
import { sheetShown } from '@/hooks/use-host-write';
import { useSheetWrite } from '@/hooks/use-sheet-write';
import { useSettings } from '@/settings/settings-context';
import { deviceHostStore } from '@/storage/device-store';
import type { TopicId } from '@/topics/environment';
import { useAttachHolder, useOpenSession } from '@/tmux/attach-context';
import { appConnections } from '@/tmux/ssh-connection';
import { captureAttachOrigin } from '@/tmux/attach-holder';
import { topicSeedFromParam } from '@/topics/topic-detail';
import { freeSessionName, sessionStem } from '@/topics/add-session';
import { topicSessionPaths } from '@/topics/host-session-paths';
import { local, refuse, then, unsure, value } from '@/topics/ask';
import { addSession, listingRead, newWindowIn, topicRead, windowFolderRead } from '@/topics/host-writes';
import { showWindow } from '@/tmux/show-window';
import { newWindowSections, windowCount, windowFolder } from '@/topics/new-window';
import { sessionPathSections, type SessionPathChoice } from '@/topics/session-paths';
import { findEnabledHost } from '@/storage/records';

const say = speakingAs(deviceLog(), 'add-session');

/**
 * The Add a Session sheet, and with `newWindow=1` New Window in…: the same
 * folder groups and search, but a row opens a Window in the Topic's Session
 * for that folder, and the sheet closes on the Terminal Screen, on that Window.
 */
export default function TopicAddSessionScreen() {
  const router = useRouter();
  const { hostId, topicId, seed: seedParam, fromAttach, created, newWindow } = useLocalSearchParams<{
    hostId: string; topicId: string; seed?: string; fromAttach?: string; created?: string; newWindow?: string;
  }>();
  const windowMode = newWindow === '1';
  const hostName = useHostName(hostId);
  const seed = useMemo(() => { const value = topicSeedFromParam(seedParam); return value?.id === topicId ? value : null; }, [seedParam, topicId]);
  const holder = useAttachHolder();
  const openSession = useOpenSession();
  const [origin] = useState(() => {
    const attach = holder.current();
    return fromAttach ? captureAttachOrigin(attach) : undefined;
  });
  const hostWrite = useSheetWrite(hostId);
  const { state, start, check } = hostWrite;
  const locked = holds(state);
  /** The Session this sheet made. Once there is one, the folder choices stay off and Retry Attach sends no second write. */
  const [made, setMade] = useState<string | null>(null);
  const madeRef = useRef<string | null>(null);
  /** The Window the Host made in `made`, which Retry Attach goes to again. Null for a Host that named none. */
  const madeWindow = useRef<string | null>(null);
  /** Cancel was tapped: callbacks that were already on their way do nothing. */
  const closed = useRef(false);
  const { appearance, palette } = useSettings();

  const folder = useNativeState('');
  const [query, setQuery] = useState('');
  const submitted = useRef('');
  const [sentQuery, setSentQuery] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const folders = useHostRead<string, SessionPathChoice[]>({
    read: async (topic, signal) => {
      const host = findEnabledHost(await deviceHostStore().load(), hostId);
      if (!host) return readFailed(new Error('This Host is no longer saved.'));
      return topicSessionPaths(host, topic as TopicId, appConnections(), signal);
    },
  });
  const { ask: askFolders } = folders;
  useEffect(() => askFolders(topicId), [askFolders, topicId]);
  const [folderError, setFolderError] = useState<string | undefined>();
  const choosing = !locked && made === null;
  // The Request of the last Create and open, and the Session name picked for
  // it, so a second try at the same folder finds the Session of the first.
  const sent = useRef<{ key: string; name: string } | null>(null);
  const [windowPick, setWindowPick] = useState<{ folder: string; newWorktree: boolean } | null>(null);
  const sections = folders.data
    ? windowMode ? newWindowSections(folders.data, query, seed) : sessionPathSections(folders.data, query)
    : [];
  // Add a Session selects a folder, and Create and open sends it. New Window in… sends at the tap.
  const choose = (directory: string) => {
    if (closed.current || madeRef.current !== null) return;
    if (windowMode) addFolder(directory);
    else setSelectedFolder(directory);
  };

  /** What this sheet's writes show, and tell once it is gone. Edit again opens the sheet at the same Topic. */
  const shown = sheetShown(
    {
      host: hostWrite.hostName,
      sending: windowMode ? `Opening a Window in ${seed?.label ?? 'the Topic'}` : `Creating a Session in ${seed?.label ?? 'the Topic'}`,
      mayHaveHappened: windowMode ? 'The Window may exist.' : 'The Session may exist.',
      done: windowMode ? `Opened a Window in ${seed?.label ?? 'the Topic'}` : `Added a Session to ${seed?.label ?? 'the Topic'}`,
      failed: windowMode ? 'Could not open a Window' : 'Could not add a Session',
    },
    () => router.push({ pathname: '/topic-add-session', params: { hostId, topicId, ...(seedParam ? { seed: seedParam } : {}), ...(newWindow ? { newWindow } : {}) } }),
  );

  const attach = (session: string, window: string | null = madeWindow.current) => local('attaching', async ({ gone }) => {
    madeRef.current = session;
    madeWindow.current = window;
    setMade(session);
    // A sheet that you left opens nothing: its end is an Event.
    if (gone() || submitted.current !== folder.value) return true as const;
    if (origin && !origin.attach) throw new Error('The Attach has ended. Open the Session from Home.');
    const attached = await openSession({ hostId, destination: { sessionName: session, topic: { id: topicId as TopicId, seed } }, origin, keyboard: 'up' });
    if (window !== null && !(await showWindow(attached, window))) say(`Window ${window} is not in ${session}; showing the Session`);
    return true as const;
  });
  const opened = (done: true | undefined) => { if (done && !closed.current && submitted.current === folder.value) router.dismissTo('/terminal'); };

  const addFolder = (wanted: string, newWorktree = false) => {
    if (closed.current || madeRef.current !== null || hostWrite.busy()) return;
    if (wanted === '') {
      setFolderError('Give a folder on the Host.');
      return;
    }
    submitted.current = folder.value;
    setSentQuery(folder.value);
    setFolderError(undefined);
    if (windowMode) setWindowPick({ folder: wanted, newWorktree });
    if (windowMode && !newWorktree) {
      void start(then(newWindowIn(topicId as TopicId, wanted), (done) => attach(done.session, done.window)), shown).then(opened);
      return;
    }
    const key = newWorktree ? `${wanted}\0new-worktree` : wanted;
    const choices = folders.data ?? [];
    const row = choices.find((choice) => choice.directory === wanted);
    // The Session's name in the Topic, as the Listing the Host Server pushes has it. It stays the same for a second
    // try at the same folder, so the Host finds the Session of the first.
    const named = sent.current?.key === key
      ? value(sent.current.name)
      : newWorktree
        ? value('')
        : then(listingRead, (listing) => value(freeSessionName(wanted, choices, listing, topicId as TopicId)));
    void start(
      then(named, (name) => {
        sent.current = { key, name };
        return then(
          addSession(topicId as TopicId, { directory: wanted, worktree: row?.worktree ?? null, name: row?.name }, newWorktree ? { newWorktree } : { chosenName: name }, JSON.stringify([key, name])),
          (added) => attach(added.session),
        );
      }),
      shown,
    ).then(opened);
  };

  const retryAttach = () => {
    const session = madeRef.current;
    if (session === null || closed.current) return;
    if (hostWrite.busy()) return;
    submitted.current = folder.value;
    setSentQuery(folder.value);
    void start(attach(session), shown).then(opened);
  };

  const create = () => (made === null ? addFolder(selectedFolder ?? folder.value.trim()) : retryAttach());

  const retry = () => {
    if (windowPick && made === null && query === sentQuery) addFolder(windowPick.folder, windowPick.newWorktree);
    else create();
  };

  // A new Session is one the Topic did not have when the sheet opened.
  const checkMade = () => {
    if (windowPick && !windowPick.newWorktree) {
      void check(then(windowFolderRead(windowPick.folder), (folder) => then(topicRead(topicId as TopicId), (topic, host) => {
        if (!seed || seed.sessions.some((session) => session.windows === null)) {
          return unsure('Check the Windows in the Topic. The old list was incomplete.');
        }
        const before = new Set(seed.sessions.flatMap((session) => session.windows?.map((window) => window.id) ?? []));
        const directory = windowFolder(folder, folders.data ?? []);
        const added = topic.sessions.flatMap((session) => session.directory === directory
          ? session.windows?.filter((window) => !before.has(window.id)).map((window) => ({ session: session.name, window: window.id })) ?? []
          : []);
        if (added.length > 1) return unsure('More than one Window opened. Check the Windows in the Topic.');
        if (added.length === 1) return attach(added[0].session, added[0].window);
        if (topic.sessions.some((session) => session.windows?.some((window) => !before.has(window.id)))) {
          return unsure('Check the Windows in the Topic. The folder did not match.');
        }
        return refuse(`${topic.label} has no new Window in that folder on ${host.displayName}.`);
      }))).then(opened);
      return;
    }
    void check(then(topicRead(topicId as TopicId), (topic, host) => {
      const before = new Set(seed?.sessions.map((session) => session.id));
      const added = topic.sessions.filter((session) => !before.has(session.id));
      if (windowPick?.newWorktree) {
        const source = folders.data?.find((row) => row.directory === windowPick.folder);
        const base = added[0]?.newWorktreeBaseName;
        const known = folders.data?.some((row) => row.directory === added[0]?.directory);
        if (!seed || added.length !== 1 || !source || !base || known || sessionStem(base) !== sessionStem(source.name)) {
          return unsure('Check the Sessions in the Topic. The new Worktree could not be identified.');
        }
      }
      return added.length ? attach(added[0].name) : refuse(`${topic.label} has no new Session on ${host.displayName}. Create and open sends it again.`);
    })).then(opened);
  };

  const cancel = () => {
    closed.current = true;
    router.back();
  };

  const saveLabel = made === null
    ? windowMode ? 'Open Window' : 'Create and open'
    : state.kind === 'done' ? 'Open Session' : 'Retry Attach';
  const notices = noticesOf(
    state.kind === 'failed' && hostWriteNotice('add-session-write', hostWrite, {
      sending: windowMode ? `Opening a Window in ${seed?.label ?? 'the Topic'}` : `Creating a Session in ${seed?.label ?? 'the Topic'}`,
      attaching: made === null ? undefined : `Opening ${made}`,
      mayHaveHappened: windowMode ? 'The Window may exist.' : 'The Session may exist.',
      onRetry: retry,
      retryLabel: made === null ? 'Retry' : 'Retry Attach',
      onCheck: checkMade,
    }),
    hostReadNotice({ key: 'add-session-folders', read: folders, doing: 'Reading folders', failure: 'blocker' }),
  );

  return (
    <View style={styles.fill}>
      <SheetWrite
        action={state}
        edited={query !== sentQuery}
        onCheck={checkMade}
        title={windowMode ? 'New Window in…' : 'Add a Session'}
        cancel={{ label: created === '1' && made === null ? 'Add later' : 'Cancel', onPress: cancel }}
        save={{
          label: saveLabel,
          onPress: state.kind === 'failed' && query === sentQuery ? retry : create,
          disabled: made === null && selectedFolder === null && query.trim() === '',
        }}
      >
        <NoticeLayer notices={notices}>
          <Host style={styles.fill} matchContents={false}>
            <Form
              modifiers={[
                environment('colorScheme', appearance),
                scrollContentBackground('hidden'),
                background(palette.background),
                tint(palette.controlAccent),
              ]}>
              <HostLine hostName={hostName} palette={palette} />
              {created === '1' && <Section modifiers={[listRowBackground(palette.rowSurface)]}>
                <Text>{seed ? `${seed.label} was created.` : 'The Topic was created.'}</Text>
                <Text>Choose a folder to add a Session, or add one later.</Text>
              </Section>}
              {selectedFolder !== null && <Section modifiers={[listRowBackground(palette.rowSurface)]}>
                <Text>{`Selected folder: ${selectedFolder}`}</Text>
              </Section>}
              <Section
                header={<SectionHeader palette={palette}>Search or enter a folder</SectionHeader>}
                modifiers={[listRowBackground(palette.rowSurface)]}>
                <TextField
                  text={folder}
                  onTextChange={(value) => { setQuery(value); setSelectedFolder(null); }}
                  placeholder="Search folders or type a path"
                  modifiers={[
                    accessibilityLabel('Search folders'),
                    textInputAutocapitalization('never'),
                    autocorrectionDisabled(),
                  ]}
                />
                <FieldError reserved error={folderError} palette={palette} />
                {folders.data !== undefined && sections.length === 0 && <Text>No matching folders.</Text>}
              </Section>
              {sections.map((section) => <Section
                key={section.id}
                header={<SectionHeader palette={palette}>{section.title}</SectionHeader>}
                modifiers={[listRowBackground(palette.rowSurface)]}>
                {section.choices.map((choice, index) => {
                  const count = 'windows' in choice ? windowCount(choice) : null;
                  const selected = selectedFolder === choice.directory;
                  const row = <Button
                  key={`${choice.directory}:${index}`}
                  onPress={() => choose(choice.directory)}
                  modifiers={[
                    disabled(!choosing),
                    accessibilityLabel(`Select folder ${choice.directory}`),
                    ...(selected ? [accessibilityAddTraits(['isSelected'])] : []),
                  ]}>
                  <HStack spacing={8}>
                  <VStack alignment="leading" spacing={3}>
                    <Text modifiers={[foregroundColor(palette.toolbarTint)]}>{choice.label}</Text>
                    <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondaryLabel), lineLimit(1)]}>{count === null ? choice.directory : `${choice.directory} · ${count}`}</Text>
                    {choice.worktree?.branch != null && <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondaryLabel)]}>{choice.worktree.branch}</Text>}
                    {choice.alsoIn.length > 0 && <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondaryLabel)]}>
                      {`Also in ${choice.alsoIn.map((topic) => topic.label).join(', ')}`}
                    </Text>}
                  </VStack>
                  <Spacer />
                  {selected && <Image systemName="checkmark" size={17} color={palette.controlAccent} />}
                  </HStack>
                </Button>;
                  // A long press on a checkout offers a new Worktree from it, as Add a Session's New Worktree does.
                  return windowMode && choice.worktree !== null ? <ContextMenu key={`${choice.directory}:${index}`}>
                    <ContextMenu.Items>
                      <Button label="New Worktree…" systemImage="plus" onPress={() => addFolder(choice.directory, true)}
                        modifiers={[accessibilityLabel('New Worktree…')]} />
                    </ContextMenu.Items>
                    <ContextMenu.Trigger>{row}</ContextMenu.Trigger>
                  </ContextMenu> : row;
                })}
              </Section>)}
              {query.trim() !== '' && <Section modifiers={[listRowBackground(palette.rowSurface)]}>
                <Button label={`Use ${query.trim()}`} onPress={() => choose(query.trim())} modifiers={[disabled(!choosing)]} />
              </Section>}

            </Form>
          </Host>
        </NoticeLayer>
      </SheetWrite>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
