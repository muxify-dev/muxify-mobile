import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  Host,
  Section,
  Text,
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
import type { Appearance } from '@/constants/app-theme';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { useHostWrite } from '@/hooks/use-host-write';
import { useSettings } from '@/settings/settings-context';
import type { TopicId } from '@/topics/environment';
import { changeTopic, pushedTopic } from '@/topics/host-writes';
import { newRequestId } from '@/topics/request';
import {
  changes,
  fieldsFromParam,
  saveTopicEdit,
  typedFields,
  type FieldErrors,
  type TopicFields,
} from '@/topics/topic-edit';

const say = speakingAs(deviceLog(), 'edit-topic');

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
  const { hostId, topicId, topic } = useLocalSearchParams<{
    hostId: string;
    topicId: string;
    topic?: string;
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
      palette={palette}
    />
  );
}

function EditForm({
  hostId,
  topicId,
  opened,
  palette,
}: {
  hostId: string;
  topicId: TopicId;
  opened: TopicFields;
  palette: Appearance;
}) {
  const router = useRouter();
  const { appearance } = useSettings();
  const hostWrite = useHostWrite(hostId);
  const { write, send, check } = hostWrite;
  const locked = write.kind === 'running' || write.kind === 'unsure';

  const title = useNativeState(opened.title);
  const note = useNativeState(opened.note ?? '');
  const [saved, setSaved] = useState(opened);
  const [titleError, setTitleError] = useState<string | undefined>();
  const errors: FieldErrors = { ...(write.kind === 'failed' ? write.fields : undefined), ...(titleError ? { title: titleError } : {}) };

  const wanted = () => typedFields(title.value, note.value);

  // Nothing is read after a Save: the Host Server pushes the Topic to the Attach.
  const finished = (done: true | undefined) => {
    if (done) router.back();
  };

  const save = () => {
    if (locked) return;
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
    // One Request id for each field write, made before the work, so that a
    // second send of a field whose answer was lost goes with its first id.
    const requests = new Map(changes(saved, fields).map(({ field }) => [field, newRequestId()]));
    void send(async ({ host, step, refuse, unsure }) => {
      const outcome = await saveTopicEdit(saved, fields, (change) =>
        changeTopic(host, topicId, change, requests.get(change.field)!, () => step('sending')));
      setSaved(outcome.saved);
      if (outcome.inDoubt !== undefined) unsure(outcome.inDoubt);
      const refused = Object.keys(outcome.errors);
      say(refused.length === 0 ? 'saved a Topic edit' : `the Host refused a Topic edit of ${refused.join(', ')}`);
      if (refused.length > 0) refuse(`${host.displayName} refused part of the edit.`, outcome.errors);
      return true as const;
    }).then(finished);
  };

  const checkSaved = () => {
    const fields = wanted();
    void check(async ({ host, refuse }) => {
      const topic = await pushedTopic(host, topicId);
      const onHost: TopicFields = { title: topic.label, note: topic.note };
      setSaved(onHost);
      if (changes(onHost, fields).length > 0) refuse(`Some changes are not on ${host.displayName}. Save sends them.`);
      return true as const;
    }).then(finished);
  };

  const notices = noticesOf(
    hostWriteNotice('topic-edit-write', hostWrite, {
      sending: `Saving ${saved.title}`,
      mayHaveHappened: 'The changes may be saved.',
      onRetry: save,
      onCheck: checkSaved,
    }),
  );

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: 'Edit Topic', gestureEnabled: write.kind !== 'running' }} />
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
              <TextField text={title} modifiers={[accessibilityLabel('Topic title'), disabled(locked)]} />
              <FieldError error={errors.title} palette={palette} />
            </Section>

            <Section
              header={<SectionHeader palette={palette}>Topic Note</SectionHeader>}
              modifiers={[listRowBackground(palette.rowSurface)]}>
              <TextField
                text={note}
                placeholder="No Note"
                modifiers={[accessibilityLabel('Topic Note'), disabled(locked)]}
              />
              <FieldError error={errors.note} palette={palette} />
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
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
