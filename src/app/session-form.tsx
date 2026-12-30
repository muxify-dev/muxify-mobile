import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Form, Host, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  autocorrectionDisabled,
  background,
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
import type { Appearance } from '@/constants/app-theme';
import { sheetShown } from '@/hooks/use-host-write';
import { useSheetWrite } from '@/hooks/use-sheet-write';
import { readFailed } from '@/ssh/host-call';
import { local, readAsk, refuse, then, unsure, value, type Stop } from '@/topics/ask';
import { useSettings } from '@/settings/settings-context';
import { execCommandRunner } from '@/tmux/exec-runner';
import { appConnections } from '@/tmux/ssh-connection';
import { useOpenSession } from '@/tmux/attach-context';
import { TmuxClient } from '@/tmux/tmux-client';
import { TmuxError } from '@/tmux/tmux-error';
import { WriteOutcomeUnknown } from '@/topics/request';

/**
 * Makes a Session on a Host.
 *
 * The one place Muxify changes what tmux is running rather than just looking
 * at it — see ADR 0005. A Session is made detached and then attached to like
 * any other, so everything after this point is the ordinary path.
 */
export default function SessionFormScreen() {
  const router = useRouter();
  const openSession = useOpenSession();
  const { hostId, draft } = useLocalSearchParams<{ hostId: string; /** The name that was sent and refused, from Edit again. */ draft?: string }>();
  const { appearance, palette } = useSettings();
  const hostWrite = useSheetWrite(hostId);
  const { write, state, start, check } = hostWrite;
  const locked = holds(state);
  const [sent, setSent] = useState('');
  // A later tap opens this Session, renaming it first if its name changed.
  const [made, setMade] = useState<string | null>(null);
  // The name of a create that got no answer. tmux has no Request id, so a
  // "duplicate session" for this name can be the Session of that create.
  const [unanswered] = useState<{ name: string | null }>(() => ({ name: null }));

  const name = useNativeState(draft ?? '');
  const [nameError, setNameError] = useState<string | undefined>();

  const attach = (session: string) => local('attaching', async ({ gone }) => {
    setMade(session);
    // A sheet that you left opens nothing: its end is an Event.
    if (gone() || name.value.trim() !== session) return true as const;
    await openSession({ hostId, destination: { sessionName: session, topic: null }, keyboard: 'up' });
    return true as const;
  });
  const opened = (session: string) => (done: true | undefined) => { if (done && name.value.trim() === session) router.dismissTo('/terminal'); };

  const create = () => {
    if (locked || hostWrite.busy()) return;
    const wanted = name.value.trim();
    if (wanted === '') {
      setNameError('Give the Session a name.');
      return;
    }
    setNameError(undefined);
    setSent(wanted);
    // tmux has no Request id and the create is not an Outbox Change: a Sessions-only Host has no Host Server.
    const create = local('connecting', async ({ host, step }): Promise<true | Stop> => {
      if (!host) return refuse('This Host is no longer saved.');
      try {
        await appConnections().write(host, async (transport) => {
          step('sending');
          // Loud when the name is taken, rather than silently handing back
          // someone else's Session — see createSessionCommand.
          const client = new TmuxClient(execCommandRunner(transport, host.tmuxExecutablePath));
          if (made) await client.renameSession(made, wanted);
          else await client.createSession(wanted);
        });
      } catch (caught) {
        if (caught instanceof WriteOutcomeUnknown) {
          unanswered.name = wanted;
          return unsure(caught.message);
        }
        if (!(caught instanceof TmuxError)) throw caught;
        if (!made && unanswered.name === wanted && isDuplicateSession(caught)) {
          setMade(wanted);
          return refuse('The Host has a Session with this name. It can be the one that you made. Retry Attach opens it.');
        }
        const aboutName = nameRefusal(caught);
        return refuse(aboutName ?? caught.message, aboutName ? { name: aboutName } : undefined);
      }
      return true as const;
    });
    void start(then(made === wanted ? value(true as const) : create, () => attach(wanted)), sheetShown(
      { host: hostWrite.hostName, sending: `Creating ${wanted}`, attaching: `Opening ${wanted}`, mayHaveHappened: 'The Session may exist.', done: `Created ${wanted}`, failed: 'Could not create the Session' },
      () => router.push({ pathname: '/session-form', params: { hostId, draft: wanted } }),
    )).then(opened(wanted));
  };

  const checkMade = () => {
    const wanted = sent;
    // A Sessions-only Host has no Host Server, so this read goes straight to tmux.
    const listed = readAsk<{ name: string }[]>(async (host) => {
      try {
        return { kind: 'answered', answer: await appConnections().read(host, (transport) =>
          new TmuxClient(execCommandRunner(transport, host.tmuxExecutablePath)).listSessions()) };
      } catch (caught) {
        return readFailed(caught);
      }
    });
    void check(then(listed, (sessions, host) => sessions.some((session) => session.name === wanted)
      ? attach(wanted)
      : refuse(`${wanted} is not on ${host.displayName}. Create makes it.`))).then(opened(wanted));
  };

  const notices = noticesOf(
    state.kind === 'failed' && hostWriteNotice('session-write', hostWrite, {
      sending: `Creating ${name.value.trim()}`,
      attaching: `Opening ${name.value.trim()}`,
      mayHaveHappened: 'The Session may exist.',
      onRetry: create,
      retryLabel: made ? 'Retry Attach' : 'Retry',
      onCheck: checkMade,
    }),
  );

  return (
    <View style={styles.fill}>
      <SheetWrite
        action={state}
        edited={name.value.trim() !== sent}
        onCheck={checkMade}
        title={'New Session'}
        cancel={{ label: 'Cancel', onPress: () => router.back() }}
        save={{ label: !made ? 'Create' : made === name.value.trim() ? 'Retry Attach' : 'Save', onPress: create }}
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
                header={<Header palette={palette}>Name</Header>}
                footer={
                  <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
                    The Session keeps this name on the Host, and every other tmux client
                    sees it.
                  </Text>
                }
                modifiers={[listRowBackground(palette.rowSurface)]}>
                <TextField
                  text={name} onTextChange={() => { if (state.kind === 'failed') hostWrite.dismiss(); }}
                  placeholder="notes"
                  modifiers={[
                    font({ textStyle: 'body', design: 'monospaced' }),
                    textInputAutocapitalization('never'),
                    autocorrectionDisabled(),
                    accessibilityLabel('Session name'),
                  ]}
                />
                <FieldError reserved error={nameError ?? (write.kind === 'failed' ? write.fields?.name : undefined)} palette={palette} />
              </Section>
            </Form>
          </Host>
        </NoticeLayer>
      </SheetWrite>
    </View>
  );
}

/** Why tmux refused the name, for the two refusals that are about it. */
function nameRefusal(error: TmuxError): string | undefined {
  if (isDuplicateSession(error)) {
    return 'A Session with that name is already running on this Host.';
  }
  if (/bad session name|invalid/i.test(error.message)) {
    return 'tmux will not accept that name. Avoid dots and colons.';
  }
  return undefined;
}

function isDuplicateSession(error: TmuxError): boolean {
  return /duplicate session/i.test(error.message);
}

function Header({ children, palette }: { children: string; palette: Appearance }) {
  return (
    <Text
      modifiers={[font({ textStyle: 'footnote', weight: 'semibold' }), foregroundColor(palette.sectionHeader)]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
