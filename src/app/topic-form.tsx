import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  Host,
  Section,
  TextField,
  useNativeState,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  background,
  disabled,
  environment,
  listRowBackground,
  scrollContentBackground,
  tint,
} from '@expo/ui/swift-ui/modifiers';

import { FieldError } from '@/components/field-error';
import { SectionHeader } from '@/components/section-header';
import { NoticeForm } from '@/components/notice-form';
import { NoticeLayer } from '@/components/notice-layer';
import { hostWriteNotice, noticesOf } from '@/domain/screen-notice';
import { useHostWrite } from '@/hooks/use-host-write';
import { useSettings } from '@/settings/settings-context';
import type { TopicId } from '@/topics/environment';
import { createTopic, pushedListing } from '@/topics/host-writes';
import { emptyTopicTitled } from '@/topics/new-topic';
import { topicSeedParam } from '@/topics/topic-detail';


export default function TopicFormScreen() {
  const router = useRouter();
  const { hostId } = useLocalSearchParams<{
    hostId: string;
  }>();
  const { appearance, palette } = useSettings();

  const title = useNativeState('');
  const [titleError, setTitleError] = useState<string | undefined>();
  const hostWrite = useHostWrite(hostId);
  const { write, check, request } = hostWrite;
  const locked = write.kind === 'running' || write.kind === 'unsure';

  const opened = (topic: TopicId | undefined, label: string) => {
    if (topic === undefined) return;
    router.replace({ pathname: '/topic-add-session', params: { hostId, topicId: topic, created: '1',
      seed: topicSeedParam({ id: topic, label, note: null, state: 'empty', sessions: [], agentPanes: [] }) } });
  };

  const save = () => {
    if (locked) return;
    const wanted = title.value.trim();
    if (wanted === '') {
      setTitleError('Give the Topic a title.');
      return;
    }
    setTitleError(undefined);
    void request(
      wanted,
      ({ host, step }, id) => createTopic(host, wanted, id, () => step('sending')),
      (made) => made.topic,
    ).then((topic) => opened(topic, wanted));
  };

  const checkMade = () => {
    const wanted = title.value.trim();
    void check(async ({ host, refuse }) => {
      return emptyTopicTitled(await pushedListing(host), wanted) ?? refuse(`${wanted} is not on ${host.displayName}. Save creates it.`);
    }).then((topic) => opened(topic, wanted));
  };

  const notices = noticesOf(
    hostWriteNotice('topic-form-write', hostWrite, {
      sending: `Creating ${title.value.trim()}`,
      mayHaveHappened: 'The Topic may exist.',
      onRetry: save,
      onCheck: checkMade,
    }),
  );

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: 'New Topic', gestureEnabled: write.kind !== 'running' }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button tintColor={palette.controlAccent} disabled={write.kind === 'running'} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" tintColor={palette.controlAccent} disabled={locked} onPress={save}>
          Save
        </Stack.Toolbar.Button>
      </Stack.Toolbar>

      <NoticeLayer notices={notices}>
        <Host style={styles.fill} matchContents={false}>
          <NoticeForm
            modifiers={[
              environment('colorScheme', appearance),
              scrollContentBackground('hidden'),
              background(palette.background),
              tint(palette.controlAccent),
            ]}>
            <Section
              header={<SectionHeader palette={palette}>Title</SectionHeader>}
              modifiers={[listRowBackground(palette.rowSurface)]}>
              <TextField
                text={title}
                placeholder="Fix login"
                modifiers={[accessibilityLabel('Topic title'), disabled(locked)]}
              />
              <FieldError error={titleError} palette={palette} />
            </Section>
          </NoticeForm>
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
