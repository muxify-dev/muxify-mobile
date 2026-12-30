import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Form, Host, Section, TextField, useNativeState } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  background,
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
import { sheetShown } from '@/hooks/use-host-write';
import { useSheetWrite } from '@/hooks/use-sheet-write';
import { useSettings } from '@/settings/settings-context';
import type { TopicId } from '@/topics/environment';
import { checkTitle, saveTitle } from '@/topics/save-topic-title';
import { topicSeedParam } from '@/topics/topic-detail';


export default function TopicFormScreen() {
  const router = useRouter();
  const { hostId, draft } = useLocalSearchParams<{
    hostId: string;
    /** The title that was sent and refused, from Edit again. */
    draft?: string;
  }>();
  const { appearance, palette } = useSettings();

  const [madeTopic, setMadeTopic] = useState<TopicId | null>(null);
  const [sent, setSent] = useState('');
  const title = useNativeState(draft ?? '');
  const [titleError, setTitleError] = useState<string | undefined>();
  const hostWrite = useSheetWrite(hostId);
  const { state, start, check } = hostWrite;
  const locked = holds(state);

  const opened = (topic: TopicId | undefined, label: string) => {
    if (topic === undefined) return;
    if (title.value.trim() !== label) {
      setMadeTopic(topic);
      return;
    }
    router.replace({ pathname: '/topic-add-session', params: { hostId, topicId: topic, created: '1',
      seed: topicSeedParam({ id: topic, label, note: null, state: 'empty', sessions: [], agentPanes: [] }) } });
  };

  const save = () => {
    if (locked || hostWrite.busy()) return;
    const wanted = title.value.trim();
    if (wanted === '') {
      setTitleError('Give the Topic a title.');
      return;
    }
    setTitleError(undefined);
    setSent(wanted);
    void start(
      saveTitle(madeTopic, wanted),
      sheetShown(
        { host: hostWrite.hostName, sending: `Creating ${wanted}`, mayHaveHappened: 'The Topic may exist.', done: `Created ${wanted}`, failed: 'Could not create the Topic' },
        () => router.push({ pathname: '/topic-form', params: { hostId, draft: wanted } }),
      ),
    ).then((topic) => opened(topic, wanted));
  };

  const checkMade = () => {
    void check(checkTitle(madeTopic, sent)).then((topic) => opened(topic, sent));
  };

  const notices = noticesOf(
    state.kind === 'failed' && hostWriteNotice('topic-form-write', hostWrite, {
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
        edited={title.value.trim() !== sent}
        onCheck={checkMade}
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
                  text={title} onTextChange={() => { if (state.kind === 'failed') hostWrite.dismiss(); }}
                  placeholder="Fix login"
                  modifiers={[accessibilityLabel('Topic title')]}
                />
                <FieldError reserved error={titleError} palette={palette} />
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
