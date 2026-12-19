import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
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
import { SectionHeader } from '@/components/section-header';
import { NoticeLayer } from '@/components/notice-layer';
import { hostWriteNotice, hostReadNotice, noticesOf } from '@/domain/screen-notice';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { useHostRead } from '@/hooks/use-host-read';
import { useHostWrite, type HostWriteRun } from '@/hooks/use-host-write';
import { useSettings } from '@/settings/settings-context';
import { deviceHostStore } from '@/storage/device-store';
import type { TopicId } from '@/topics/environment';
import { useAttachHolder, useOpenSession } from '@/tmux/attach-context';
import { appConnections } from '@/tmux/ssh-connection';
import { captureAttachOrigin } from '@/tmux/attach-holder';
import { topicSeedFromParam } from '@/topics/topic-detail';
import { freeSessionName } from '@/topics/add-session';
import { topicSessionPaths } from '@/topics/host-session-paths';
import { addSession, newWindowIn, pushedListing, pushedTopic } from '@/topics/host-writes';
import { showWindow } from '@/tmux/show-window';
import { newWindowSections, windowCount } from '@/topics/new-window';
import { intentAfter, intentFor, type Intent } from '@/topics/request';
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
  const seed = useMemo(() => { const value = topicSeedFromParam(seedParam); return value?.id === topicId ? value : null; }, [seedParam, topicId]);
  const holder = useAttachHolder();
  const openSession = useOpenSession();
  const [origin] = useState(() => {
    const attach = holder.current();
    return fromAttach ? captureAttachOrigin(attach) : undefined;
  });
  const hostWrite = useHostWrite(hostId);
  const { write, send, check } = hostWrite;
  const locked = write.kind === 'running' || write.kind === 'unsure';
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
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const folders = useHostRead<string, SessionPathChoice[]>({
    read: async (topic, signal) => {
      const host = findEnabledHost(await deviceHostStore().load(), hostId);
      if (!host) throw new Error('This Host is no longer saved.');
      return topicSessionPaths(host, topic as TopicId, appConnections(), signal);
    },
  });
  const { ask: askFolders } = folders;
  useEffect(() => askFolders(topicId), [askFolders, topicId]);
  const [folderError, setFolderError] = useState<string | undefined>();
  const choosing = !locked && made === null;
  // The Request of the last Create and open, and the Session name picked for
  // it, so a second try at the same folder finds the Session of the first.
  const sent = useRef<{ intent: Intent; name: string } | null>(null);
  const sections = folders.data
    ? windowMode ? newWindowSections(folders.data, query, seed) : sessionPathSections(folders.data, query)
    : [];
  // Add a Session selects a folder, and Create and open sends it. New Window in… sends at the tap.
  const choose = (directory: string) => {
    if (closed.current || madeRef.current !== null) return;
    if (windowMode) addFolder(directory);
    else setSelectedFolder(directory);
  };

  const attach = async (session: string, step: HostWriteRun['step'], window: string | null = madeWindow.current) => {
    madeRef.current = session;
    madeWindow.current = window;
    setMade(session);
    step('attaching');
    if (origin && !origin.attach) throw new Error('The Attach has ended. Open the Session from Home.');
    const attached = await openSession({ hostId, destination: { sessionName: session, topic: { id: topicId as TopicId, seed } }, origin, keyboard: 'up' });
    if (window !== null && !(await showWindow(attached, window))) say(`Window ${window} is not in ${session}; showing the Session`);
    return true as const;
  };
  const opened = (done: true | undefined) => { if (done && !closed.current) router.dismissTo('/terminal'); };

  const addFolder = (wanted: string, newWorktree = false) => {
    if (closed.current || madeRef.current !== null) return;
    if (wanted === '') {
      setFolderError('Give a folder on the Host.');
      return;
    }
    setFolderError(undefined);
    if (windowMode && !newWorktree) {
      void send(async ({ host, step, refuse, unsure }) => {
        const intent = intentFor(sent.current?.intent ?? null, wanted);
        sent.current = { intent, name: wanted };
        const done = await newWindowIn(host, topicId as TopicId, wanted, intent.request, () => step('sending'));
        if (intentAfter(intent, done) === null) sent.current = null;
        if (done.kind === 'failed') {
          say(`${host.displayName} opened no Window: ${done.error}`);
          return refuse(done.error);
        }
        if (done.kind === 'unknown') {
          say(`${host.displayName} did not confirm a Window: ${done.message}`);
          return unsure(done.message);
        }
        say(`${host.displayName} opened a Window in ${done.session}`);
        return attach(done.session, step, done.window);
      }).then(opened);
      return;
    }
    void send(async ({ host, step, refuse, unsure }) => {
      const intent = intentFor(sent.current?.intent ?? null, newWorktree ? `${wanted}\0new-worktree` : wanted);
      const choices = folders.data ?? [];
      if (sent.current?.intent !== intent) {
        // The Session's name in the Topic, as the Listing the Host Server pushes has it, so a second send finds it.
        const name = newWorktree ? '' : freeSessionName(wanted, choices, await pushedListing(host), topicId as TopicId);
        sent.current = { intent, name };
      }
      const { name } = sent.current!;
      const row = choices.find((choice) => choice.directory === wanted);
      const added = await addSession(
        host,
        topicId as TopicId,
        { directory: wanted, worktree: row?.worktree ?? null, name: row?.name },
        newWorktree ? { newWorktree } : { chosenName: name },
        intent.request,
        () => step('sending'),
      );
      if (intentAfter(intent, added) === null) sent.current = null;
      if (added.kind === 'failed') {
        say(`${host.displayName} made no Session: ${added.error}`);
        return refuse(added.error);
      }
      if (added.kind === 'unknown') {
        say(`${host.displayName} did not confirm a Session: ${added.message}`);
        return unsure(added.message);
      }
      say(`${host.displayName} made ${added.session}`);
      return attach(added.session, step);
    }).then(opened);
  };

  const retryAttach = () => {
    const session = madeRef.current;
    if (session === null || closed.current) return;
    void send(({ step }) => attach(session, step)).then(opened);
  };

  const create = () => (made === null ? addFolder(selectedFolder ?? folder.value.trim()) : retryAttach());

  // A new Session is one the Topic did not have when the sheet opened.
  const checkMade = () => {
    void check(async ({ host, step, refuse }) => {
      const topic = await pushedTopic(host, topicId as TopicId);
      const before = new Set(seed?.sessions.map((session) => session.id));
      const added = topic.sessions.find((session) => !before.has(session.id));
      if (!added) return refuse(`${topic.label} has no new Session on ${host.displayName}. Create and open sends it again.`);
      return attach(added.name, step);
    }).then(opened);
  };

  const cancel = () => {
    if (write.kind === 'running') return;
    closed.current = true;
    router.back();
  };

  const notices = noticesOf(
    hostWriteNotice('add-session-write', hostWrite, {
      sending: windowMode ? `Opening a Window in ${seed?.label ?? 'the Topic'}` : `Creating a Session in ${seed?.label ?? 'the Topic'}`,
      attaching: made === null ? undefined : `Opening ${made}`,
      mayHaveHappened: windowMode ? 'The Window may exist.' : 'The Session may exist.',
      onRetry: create,
      retryLabel: made === null ? 'Retry' : 'Retry Attach',
      onCheck: windowMode ? create : checkMade,
    }),
    hostReadNotice({ key: 'add-session-folders', read: folders, doing: 'Reading folders', failure: 'blocker' }),
  );

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: windowMode ? 'New Window in…' : 'Add a Session', gestureEnabled: write.kind !== 'running' }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button tintColor={palette.controlAccent} disabled={write.kind === 'running'} onPress={cancel}>
          {created === '1' && made === null ? 'Add later' : 'Cancel'}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          variant="done"
          tintColor={palette.controlAccent}
          disabled={locked || (made === null && selectedFolder === null && query.trim() === '')}
          onPress={create}>
          {made === null ? windowMode ? 'Open Window' : 'Create and open' : 'Retry Attach'}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>

      <NoticeLayer notices={notices}>
        <Host style={styles.fill} matchContents={false}>
          <Form
            modifiers={[
              environment('colorScheme', appearance),
              scrollContentBackground('hidden'),
              background(palette.background),
              tint(palette.controlAccent),
            ]}>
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
                  disabled(!choosing),
                ]}
              />
              <FieldError error={folderError} palette={palette} />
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
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
