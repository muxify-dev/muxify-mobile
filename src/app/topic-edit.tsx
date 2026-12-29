import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Form, Host, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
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
import type { Appearance } from '@/constants/app-theme';
import { sheetShown } from '@/hooks/use-host-write';
import { useSheetWrite } from '@/hooks/use-sheet-write';
import { useSettings } from '@/settings/settings-context';
import type { TopicId } from '@/topics/environment';
import { refuse, then, value } from '@/topics/ask';
import { topicRead } from '@/topics/host-writes';
import { saveTopicEdit } from '@/topics/save-topic-edit';
import {
  changes,
  fieldsFromParam,
  fieldsParam,
  typedFields,
  type FieldErrors,
  type TopicFields,
} from '@/topics/topic-edit';

/**
 * Changes a Topic's title and Topic Note, as Rename Topic and Set Topic
 * Note do on the Mac.
 *
 * Save sends only the fields that differ from what the Host last had. A field
 * the Host refuses shows its reason under it and the sheet stays open, and the
 * next Save sends only what still differs. The Host Server pushes the change
 * to the Attach, which reads nothing after a Save.
 */
export default function TopicEditScreen() {
  const { hostId, topicId, topic, draft } = useLocalSearchParams<{
    hostId: string;
    topicId: string;
    topic?: string;
    /** The fields that were sent and refused, from Edit again. `topic` stays what the Host had. */
    draft?: string;
  }>();
  const opened = useMemo(() => fieldsFromParam(topic), [topic]);
  const { palette } = useSettings();

  if (opened === null) {
    return (
      <View style={[styles.fill, styles.center]}>
        <Stack.Screen options={{ title: 'Edit Topic' }} />
        <Text>This link names no Topic to edit.</Text>
      </View>
    );
  }
  return (
    <EditForm
      hostId={hostId}
      topicId={topicId as TopicId}
      opened={opened}
      draft={fieldsFromParam(draft)}
      topicParam={topic}
      palette={palette}
    />
  );
}

function EditForm({
  hostId,
  topicId,
  opened,
  draft,
  topicParam,
  palette,
}: {
  hostId: string;
  topicId: TopicId;
  opened: TopicFields;
  draft: TopicFields | null;
  topicParam: string | undefined;
  palette: Appearance;
}) {
  const router = useRouter();
  const { appearance } = useSettings();
  const hostWrite = useSheetWrite(hostId);
  const { write, state, start, check } = hostWrite;
  const locked = holds(state);

  const title = useNativeState((draft ?? opened).title);
  const note = useNativeState((draft ?? opened).note ?? '');
  const [sent, setSent] = useState(opened);
  const [saved, setSaved] = useState(opened);
  const [titleError, setTitleError] = useState<string | undefined>();
  const errors: FieldErrors = { ...(write.kind === 'failed' ? write.fields : undefined), ...(titleError ? { title: titleError } : {}) };

  const wanted = () => typedFields(title.value, note.value);

  // Nothing is read after a Save: the Host Server pushes the Topic to the Attach.
  const finished = (fields: TopicFields) => (done: true | undefined) => {
    if (done && changes(fields, wanted()).length === 0) router.back();
  };

  const save = () => {
    if (locked || hostWrite.busy()) return;
    const fields = wanted();
    if (fields.title === '') {
      setTitleError('Give the Topic a title.');
      return;
    }
    setTitleError(undefined);
    if (changes(saved, fields).length === 0) {
      router.back();
      return;
    }
    setSent(fields);
    void start(saveTopicEdit(topicId, saved, fields, setSaved), sheetShown(
      { host: hostWrite.hostName, sending: `Saving ${saved.title}`, mayHaveHappened: 'The changes may be saved.', done: `Saved ${fields.title}`, failed: 'Could not save the Topic' },
      () => router.push({ pathname: '/topic-edit', params: { hostId, topicId, topic: topicParam, draft: fieldsParam(fields) } }),
    )).then(finished(fields));
  };

  const checkSaved = () => {
    const fields = sent;
    void check(then(topicRead(topicId), (topic, host) => {
      const onHost: TopicFields = { title: topic.label, note: topic.note };
      setSaved(onHost);
      return changes(onHost, fields).length > 0 ? refuse(`Some changes are not on ${host.displayName}. Save sends them.`) : value(true as const);
    })).then(finished(fields));
  };

  const notices = noticesOf(
    state.kind === 'failed' && hostWriteNotice('topic-edit-write', hostWrite, {
      sending: `Saving ${saved.title}`,
      mayHaveHappened: 'The changes may be saved.',
      onRetry: save,
      onCheck: checkSaved,
    }),
  );

  return (
    <View style={styles.fill}>
      <SheetWrite
        action={state}
        edited={changes(sent, wanted()).length > 0}
        onCheck={checkSaved}
        title="Edit Topic"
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
                <TextField text={title} onTextChange={() => { if (state.kind === 'failed') hostWrite.dismiss(); }} modifiers={[accessibilityLabel('Topic title')]} />
                <FieldError reserved error={errors.title} palette={palette} />
              </Section>

              <Section
                header={<SectionHeader palette={palette}>Topic Note</SectionHeader>}
                modifiers={[listRowBackground(palette.rowSurface)]}>
                <TextField
                  text={note} onTextChange={() => { if (state.kind === 'failed') hostWrite.dismiss(); }}
                  placeholder="No Note"
                  modifiers={[accessibilityLabel('Topic Note')]}
                />
                <FieldError reserved error={errors.note} palette={palette} />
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
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
