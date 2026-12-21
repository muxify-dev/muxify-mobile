import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Form, Host, Section, TextField, useNativeState } from '@expo/ui/swift-ui';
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
import { NoticeLayer } from '@/components/notice-layer';
import { SheetWrite } from '@/components/sheet-write';
import { holds } from '@/domain/pending-action';
import { hostWriteNotice, noticesOf } from '@/domain/screen-notice';
import { SHEET, useHostWrite } from '@/hooks/use-host-write';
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
  const { state, check, request } = hostWrite;
  const locked = holds(state);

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
      SHEET,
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
      <SheetWrite
        action={state}
        title={'New Topic'}
        cancel={{ label: 'Cancel', onPress: () => router.back() }}
        save={{ label: 'Save', onPress: save }}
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
