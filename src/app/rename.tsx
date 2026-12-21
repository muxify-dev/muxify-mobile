import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Form, Host, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  autocorrectionDisabled,
  background,
  disabled,
  environment,
  font,
  foregroundColor,
  listRowBackground,
  scrollContentBackground,
  textInputAutocapitalization,
  tint,
} from '@expo/ui/swift-ui/modifiers';

import { FieldError } from '@/components/field-error';
import { NoticeLayer } from '@/components/notice-layer';
import { SheetWrite } from '@/components/sheet-write';
import { holds } from '@/domain/pending-action';
import { hostWriteNotice, noticesOf } from '@/domain/screen-notice';
import { SectionHeader } from '@/components/section-header';
import { sheetShown, useHostWrite } from '@/hooks/use-host-write';
import { useSettings } from '@/settings/settings-context';
import type { SessionId } from '@/topics/environment';
import { refuse, then, value } from '@/topics/ask';
import { listingRead } from '@/topics/host-writes';
import { tmuxOrder, type TmuxOrder } from '@/topics/tmux-order';

/** What the sheet renames: a Session or a Window, by tmux's id, with the name it had when the sheet opened. */
export type RenameParams = { hostId: string; kind: 'session' | 'window'; id: string; name: string; draft?: string };

/**
 * Rename Session and Rename Window, as the Mac's do: one name, sent as one
 * Host Write. The Host keeps a Topic's slug after a Session's name, and a name
 * another Session has gets +2. The Host Server pushes the new name to the
 * Listing and the Attach, which read nothing after a Save.
 */
export default function RenameScreen() {
  const router = useRouter();
  const { hostId, kind, id, name: was, draft } = useLocalSearchParams<RenameParams>();
  const { appearance, palette } = useSettings();
  const hostWrite = useHostWrite(hostId);
  const { state, start, check } = hostWrite;
  const locked = holds(state);
  const what = kind === 'window' ? 'Window' : 'Session';

  const name = useNativeState(draft ?? was ?? '');
  const [nameError, setNameError] = useState<string | undefined>();
  const wanted = () => name.value.trim();
  const finished = (done: true | undefined) => { if (done) router.back(); };

  const save = () => {
    if (locked) return;
    const typed = wanted();
    if (typed === '') {
      setNameError(`Give the ${what} a name.`);
      return;
    }
    setNameError(undefined);
    if (typed === was) {
      router.back();
      return;
    }
    const order: TmuxOrder = kind === 'window'
      ? { kind: 'rename-window', window: id, name: typed }
      : { kind: 'rename-session', session: id as SessionId, name: typed };
    void start(tmuxOrder(order), sheetShown(
      { host: hostWrite.hostName, sending: `Renaming ${was}`, mayHaveHappened: `The ${what} may have its new name.`, done: `Renamed to ${typed}`, failed: `Could not rename` },
      () => router.push({ pathname: '/rename', params: { hostId, kind, id, name: was ?? '', draft: typed } }),
    )).then(finished);
  };

  // The Listing as the Host Server pushes it now: the Session or Window with its new name, or still with the old one.
  const checkRenamed = () => {
    const typed = wanted();
    void check(then(listingRead, (snapshot, host) => {
      const now = kind === 'window'
        ? snapshot.sessions.flatMap((session) => session.windows ?? []).find((window) => window.id === id)?.name
        : snapshot.sessions.find((session) => session.id === id)?.name;
      if (now === undefined) return refuse(`The ${what} is no longer on ${host.displayName}.`);
      const renamed = kind === 'window' ? now === typed : now !== was;
      return renamed ? value(true as const) : refuse(`${host.displayName} has the old name. Save sends the new one.`);
    })).then(finished);
  };

  const notices = noticesOf(hostWriteNotice('rename-write', hostWrite, {
    sending: `Renaming ${was}`,
    mayHaveHappened: `The ${what} may have its new name.`,
    onRetry: save,
    onCheck: checkRenamed,
  }));

  return (
    <View style={styles.fill}>
      <SheetWrite
        action={state}
        title={`Rename ${what}`}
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
                header={<SectionHeader palette={palette}>Name</SectionHeader>}
                footer={
                  <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
                    {kind === 'window'
                      ? 'Every tmux client on the Host sees the new name.'
                      : "A Session in a Topic keeps the Topic's name after it, and a name that another Session has gets +2."}
                  </Text>
                }
                modifiers={[listRowBackground(palette.rowSurface)]}>
                <TextField
                  text={name}
                  modifiers={[
                    font({ textStyle: 'body', design: 'monospaced' }),
                    textInputAutocapitalization('never'),
                    autocorrectionDisabled(),
                    accessibilityLabel(`${what} name`),
                    disabled(locked),
                  ]}
                />
                <FieldError error={nameError} palette={palette} />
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
