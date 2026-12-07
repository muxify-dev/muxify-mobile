import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Form, Host, HStack, ProgressView, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  background,
  disabled,
  environment,
  foregroundColor,
  listRowBackground,
  onSubmit,
  scrollContentBackground,
  submitLabel,
  tint,
} from '@expo/ui/swift-ui/modifiers';

import { FieldError } from '@/components/field-error';
import { NoticeLayer } from '@/components/notice-layer';
import { hostWriteNotice, noticesOf, TRYING_AGAIN } from '@/domain/screen-notice';
import { contentMargins } from '@/lib/content-margins';
import { SectionHeader } from '@/components/section-header';
import { useHostListing, useLiveListing } from '@/hooks/use-host-listing';
import { useHostWrite } from '@/hooks/use-host-write';
import type { Appearance } from '@/constants/app-theme';
import { useSettings } from '@/settings/settings-context';
import { useAttachHolder } from '@/tmux/attach-context';
import { openTopics, type SessionId } from '@/topics/environment';
import { moveSession, pushedListing } from '@/topics/host-writes';
import { topicsUnavailable } from '@/topics/host-topics';
import { movedTopic, type MoveDestination, type Moved } from '@/topics/move-to-topic';

/** The Session the sheet moves, by tmux's id, with the name it had when the sheet opened. */
export type MoveToTopicParams = { hostId: string; session: SessionId; name: string };

/**
 * Move to Topic, as the Mac's Session menu has it: a Session goes into
 * another open Topic, or into a new Topic, which takes the place of a Board
 * Session's card. The choices are the open Topics of the Listing the Host
 * Server pushes, in Board order. The move is one Host Write; the Host renames
 * the Session for its Topic, and an Attach on it then holds that Topic.
 */
export default function MoveToTopicScreen() {
  const router = useRouter();
  const holder = useAttachHolder();
  const { hostId, session, name } = useLocalSearchParams<MoveToTopicParams>();
  const { appearance, palette } = useSettings();
  // The sheet holds the Host's Connection while it is open, as the Host Screen
  // does, so the Listing comes even when no Connection was up, and a Host
  // that cannot be reached says why, with Try again.
  const listing = useHostListing(hostId);
  const snapshot = useLiveListing(hostId)?.received?.snapshot ?? null;
  const { write, hostName, check, request, dismiss } = useHostWrite(hostId);
  const locked = write.kind === 'running' || write.kind === 'unsure';

  const [naming, setNaming] = useState(false);
  const title = useNativeState('');
  const [titleError, setTitleError] = useState<string | undefined>();
  // Where the last move went, for Retry and Check.
  const [sent, setSent] = useState<MoveDestination | null>(null);

  const moved = (done: Moved | undefined) => {
    if (done === undefined) return;
    const attach = holder.current();
    if (attach?.hostId === hostId) attach.movedIntoTopic(session, name, done.topic);
    router.back();
  };

  const move = (to: MoveDestination) => {
    if (locked) return;
    setSent(to);
    void request(
      JSON.stringify(to),
      ({ host, step }, id) => moveSession(host, session, to, id, () => step('sending')),
      (done) => done,
    ).then(moved);
  };

  const create = () => {
    const wanted = title.value.trim();
    if (wanted === '') {
      setTitleError('Give the Topic a title.');
      return;
    }
    setTitleError(undefined);
    move({ kind: 'new-topic', title: wanted });
  };

  const checkMoved = () => {
    if (sent === null) return;
    void check(async ({ host, refuse }) => {
      const topic = movedTopic(await pushedListing(host), session, sent);
      return topic === null ? refuse(`${name} is not in the Topic on ${host.displayName}. Retry sends the move again.`) : { topic };
    }).then(moved);
  };

  const form = [
    environment('colorScheme', appearance),
    scrollContentBackground('hidden'),
    background(palette.background),
    tint(palette.controlAccent),
  ];
  // Every open Topic but the one the Session is in.
  const topics = snapshot === null ? null : openTopics(snapshot)
    .filter((topic) => topic.id !== snapshot.sessions.find((each) => each.id === session)?.topic);

  const notices = noticesOf(
    hostWriteNotice({
      key: 'move-write',
      write,
      words: { host: hostName, sending: `Moving ${name}`, mayHaveHappened: `${name} may be in the Topic.` },
      onRetry: naming ? create : () => { if (sent) move(sent); },
      onCheck: checkMoved,
      onClose: dismiss,
    }),
  );

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: naming ? 'New Topic' : 'Move to Topic', gestureEnabled: write.kind !== 'running' }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button tintColor={palette.controlAccent} disabled={write.kind === 'running'} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      {naming ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button variant="done" tintColor={palette.controlAccent} disabled={locked} onPress={create}>
            Create
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}

      <NoticeLayer notices={notices} palette={palette} appearance={appearance}>
        {(inset) => (
      <Host style={styles.fill} matchContents={false}>
        <Form modifiers={[...form, contentMargins({ top: inset })]}>
          {naming ? (
            <Section
              header={<SectionHeader palette={palette}>Title</SectionHeader>}
              modifiers={[listRowBackground(palette.rowSurface)]}>
              <TextField
                text={title}
                autoFocus
                placeholder="Fix login"
                modifiers={[accessibilityLabel('Topic title'), disabled(locked), submitLabel('done'), onSubmit(create)]}
              />
              <FieldError error={titleError} palette={palette} />
            </Section>
          ) : (
            <>
              <Section modifiers={[listRowBackground(palette.rowSurface)]}>
                <Button
                  label="New Topic…"
                  systemImage="folder.badge.plus"
                  onPress={() => setNaming(true)}
                  modifiers={[accessibilityLabel('New Topic…'), disabled(locked)]}
                />
              </Section>
              <Section
                header={<SectionHeader palette={palette}>Open Topics</SectionHeader>}
                modifiers={[listRowBackground(palette.rowSurface)]}>
                {topics === null ? (
                  <TopicsRead listing={listing} palette={palette} />
                ) : topics.length === 0 ? (
                  <Text modifiers={[foregroundColor(palette.secondaryLabel)]}>No open Topics</Text>
                ) : topics.map((topic) => (
                  <Button
                    key={topic.id}
                    label={topic.label}
                    onPress={() => move({ kind: 'topic', topic: topic.id })}
                    modifiers={[accessibilityLabel(`Topic ${topic.label}`), disabled(locked)]}
                  />
                ))}
              </Section>
            </>
          )}
        </Form>
      </Host>
        )}
      </NoticeLayer>
    </View>
  );
}

/** What the Topics wait for: the Host's first push, or a Try again after the Host could not be used. */
function TopicsRead({ listing, palette }: { listing: ReturnType<typeof useHostListing>; palette: Appearance }) {
  const { topics, problem, retry, retrying } = listing;
  const reason = topics.kind === 'failed' ? topics.error
    : topics.kind === 'host-problem' ? problem?.detail ?? 'The Host could not be used.'
    : null;
  if (topics.kind === 'unavailable') {
    return <Text modifiers={[foregroundColor(palette.secondaryLabel)]}>{topicsUnavailable(topics.host, topics.reason)}</Text>;
  }
  return (
    <>
      {reason === null || retrying ? (
        <HStack spacing={10}>
          <ProgressView />
          <Text modifiers={[foregroundColor(palette.secondaryLabel)]}>{reason === null ? 'Reading Topics…' : TRYING_AGAIN}</Text>
        </HStack>
      ) : null}
      {reason === null ? null : (
        <>
          <Text modifiers={[foregroundColor(palette.destructive)]}>{reason}</Text>
          <Button
            label="Try again"
            onPress={retry}
            modifiers={[disabled(retrying), accessibilityLabel(retrying ? 'Try again, in progress' : 'Try again')]}
          />
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
