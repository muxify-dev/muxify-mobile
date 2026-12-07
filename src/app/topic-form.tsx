import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  Host,
  HStack,
  ScrollView,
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

import { useConfigTags } from '@/hooks/use-config-tags';
import { FieldError } from '@/components/field-error';
import { SectionHeader } from '@/components/section-header';
import { TagChoice } from '@/components/tag-choice';
import { NoticeForm } from '@/components/notice-form';
import { NoticeLayer } from '@/components/notice-layer';
import { hostWriteNotice, hostReadNotice, noticesOf } from '@/domain/screen-notice';
import { toggled } from '@/lib/toggled';
import { useFailureEvent } from '@/hooks/use-failure-event';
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
  const tagsRead = useConfigTags(hostId);
  const tagsFailure = useFailureEvent(tagsRead.error);
  const tags = tagsRead.data ?? null;

  const title = useNativeState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [titleError, setTitleError] = useState<string | undefined>();
  const hostWrite = useHostWrite(hostId);
  const { write, check, request } = hostWrite;
  const locked = write.kind === 'running' || write.kind === 'unsure';

  const toggle = useCallback((name: string) => {
    setChosen((previous) => toggled(previous, name));
  }, []);

  // In Config order, as the Mac lists a Topic's Tags. Before the Tags read answers none can be chosen.
  const chosenTags = (tags ?? []).filter((tag) => chosen.has(tag.name)).map((tag) => tag.name);

  const opened = (topic: TopicId | undefined, label: string) => {
    if (topic === undefined) return;
    router.replace({ pathname: '/topic-add-session', params: { hostId, topicId: topic, created: '1',
      seed: topicSeedParam({ id: topic, label, note: null, tags: chosenTags, state: 'empty', sessions: [], agentPanes: [] }) } });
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
      JSON.stringify([wanted, chosenTags]),
      ({ host, step }, id) => createTopic(host, wanted, chosenTags, id, () => step('sending')),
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
    !tagsFailure.closed && hostReadNotice({
      key: 'topic-form-tags', read: tagsRead, doing: 'Reading Tags', failure: 'event', at: tagsFailure.at, onClose: tagsFailure.close,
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

            {tags === null || tags.length === 0 ? null : (
              <Section
                header={<SectionHeader palette={palette}>Tags</SectionHeader>}
                modifiers={[listRowBackground(palette.rowSurface)]}>
                <ScrollView axes="horizontal" showsIndicators={false}>
                  <HStack spacing={8}>
                    {tags.map((tag) => (
                      <TagChoice
                        key={tag.name}
                        tag={tag}
                        chosen={chosen.has(tag.name)}
                        appearance={appearance}
                        fallbackColor={palette.secondaryLabel}
                        disabled={locked}
                        onPress={() => toggle(tag.name)}
                      />
                    ))}
                  </HStack>
                </ScrollView>
              </Section>
            )}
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
