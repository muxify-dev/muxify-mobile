import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  Button,
  Form,
  Host,
  Picker,
  SecureField,
  Section,
  Text,
  TextField,
  Toggle,
  useNativeState,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  autocorrectionDisabled,
  background,
  disabled,
  environment,
  font,
  foregroundColor,
  frame,
  keyboardType,
  listRowBackground,
  lineLimit,
  pickerStyle,
  scrollContentBackground,
  tag,
  textInputAutocapitalization,
  tint,
} from '@expo/ui/swift-ui/modifiers';

import { SectionHeader } from '@/components/section-header';
import type { Appearance } from '@/constants/app-theme';
import { useDeleteHost } from '@/hooks/use-delete-host';
import { useSetHostDisabled } from '@/hooks/use-set-host-disabled';
import { useSettings } from '@/settings/settings-context';
import { tailnetAvailable } from '@/tailnet/tailnet';
import {
  emptyHostDraft,
  validateHostDraft,
  type HostDraft,
  type HostDraftField,
  type IdentityKind,
} from '@/domain/validate-host-draft';
import { deviceHostStore } from '@/storage/device-store';

/**
 * Add or edit a Host, as a sheet over the list.
 *
 * One form for both, because a typo in an address should not mean recreating
 * the Host and losing what is attached to it. Editing keeps the Host's id, so
 * its Fingerprint and its place in the list survive.
 *
 * Validation runs here, before any Connection: a typo should produce an
 * immediate, specific answer rather than a network error thirty seconds later.
 */
export default function HostFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [loaded, setLoaded] = useState<{ draft: HostDraft; identityId?: string; state?: HostState } | null>(null);

  useEffect(() => {
    void (async () => {
      const records = await deviceHostStore().load();
      const host = records.hosts.find((candidate) => candidate.id === id);
      if (!id || !host) {
        setLoaded({ draft: emptyHostDraft() });
        return;
      }
      const identity = records.identities.find((candidate) => candidate.id === host.identityId);
      setLoaded({
        identityId: host.identityId,
        state: { on: host.disabled !== true, shownOnHome: host.hidden !== true },
        draft: {
          ...emptyHostDraft(),
          displayName: host.displayName,
          address: host.address,
          port: String(host.port),
          username: identity?.username ?? '',
          tmuxExecutablePath: host.tmuxExecutablePath ?? '',
          overTailscale: host.overTailscale ?? false,
          identityKind: identity?.kind ?? 'password',
        },
      });
    })();
  }, [id]);

  // Remounted once the record arrives, because the native fields take their
  // starting text when they are created and there is nothing to set it with
  // afterwards that would not fight the user's typing.
  if (!loaded) return <View style={styles.fill} />;
  return <HostForm hostId={id} identityId={loaded.identityId} initial={loaded.draft} initialState={loaded.state} />;
}

/** A saved Host's on or off and its Show on Home, which the form shows only for a Host that exists. */
interface HostState {
  on: boolean;
  shownOnHome: boolean;
}

function HostForm({
  hostId,
  identityId,
  initial,
  initialState,
}: {
  hostId?: string;
  identityId?: string;
  initial: HostDraft;
  initialState?: HostState;
}) {
  const router = useRouter();
  const setHostDisabled = useSetHostDisabled();
  const deleteHost = useDeleteHost();
  const [state, setState] = useState(initialState);
  const { appearance, palette } = useSettings();
  const [errors, setErrors] = useState<Partial<Record<HostDraftField, string>>>({});
  const [identityKind, setIdentityKind] = useState<IdentityKind>(initial.identityKind);
  const [overTailscale, setOverTailscale] = useState(initial.overTailscale);

  const displayName = useNativeState(initial.displayName);
  const address = useNativeState(initial.address);
  const port = useNativeState(initial.port);
  const username = useNativeState(initial.username);
  const password = useNativeState('');
  const privateKeyPem = useNativeState('');
  const tmuxExecutablePath = useNativeState(initial.tmuxExecutablePath);

  const save = useCallback(() => {
    const draft: HostDraft = {
      displayName: displayName.value,
      address: address.value,
      port: port.value,
      username: username.value,
      password: password.value,
      privateKeyPem: privateKeyPem.value,
      tmuxExecutablePath: tmuxExecutablePath.value,
      overTailscale,
      identityKind,
    };
    const validation = validateHostDraft(draft, { requireCredential: hostId === undefined });
    setErrors(validation.errors);
    if (!validation.ok) return;

    void (async () => {
      await deviceHostStore().saveHost({
        host: {
          id: hostId,
          displayName: draft.displayName.trim(),
          address: draft.address.trim(),
          port: Number(draft.port),
          tmuxExecutablePath: draft.tmuxExecutablePath.trim() || undefined,
          overTailscale: draft.overTailscale || undefined,
        },
        identity: { id: identityId, username: draft.username.trim(), kind: identityKind },
        // Empty on an edit means "keep what the keychain already holds", so a
        // changed address does not mean retyping a private key.
        credential: identityKind === 'password' ? draft.password : draft.privateKeyPem,
      });
      // After the record, so that the Connections that turning off closes are
      // closed for the Host as it is now saved.
      if (hostId && state && initialState) {
        if (state.on !== initialState.on) await setHostDisabled(hostId, !state.on);
        if (state.shownOnHome !== initialState.shownOnHome) await deviceHostStore().setHostHidden(hostId, !state.shownOnHome);
      }
      router.back();
    })();
  }, [
    displayName,
    address,
    port,
    username,
    password,
    privateKeyPem,
    tmuxExecutablePath,
    overTailscale,
    identityKind,
    hostId,
    identityId,
    state,
    initialState,
    setHostDisabled,
    router,
  ]);

  const keptPlaceholder = hostId ? 'Leave blank to keep the stored one' : undefined;

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: hostId ? 'Edit Host' : 'New Host' }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button tintColor={palette.controlAccent} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" tintColor={palette.controlAccent} onPress={save}>
          {hostId ? 'Save' : 'Add'}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>

      <Host style={styles.fill} matchContents={false}>
        <Form
          modifiers={[
            environment('colorScheme', appearance),
            scrollContentBackground('hidden'),
            background(palette.background),
            tint(palette.controlAccent),
          ]}>
          {hostId && state ? (
            <Section
              footer={
                <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
                  A Host that is off stays in Settings › Hosts, and the app shows it nowhere else and
                  never connects to it. A Host that is not shown on Home stays on, so Go to and New
                  Session still find it.
                </Text>
              }
              modifiers={[listRowBackground(palette.rowSurface)]}>
              <Toggle
                label="On"
                isOn={state.on}
                onIsOnChange={(on) => setState({ ...state, on })}
                modifiers={[tint(palette.controlAccent), accessibilityLabel(`${initial.displayName} on`)]}
              />
              <Toggle
                label="Show on Home"
                isOn={state.shownOnHome}
                onIsOnChange={(shownOnHome) => setState({ ...state, shownOnHome })}
                modifiers={[
                  tint(palette.controlAccent),
                  // An off Host is on no screen, so whether Home would show it does not matter until it is on.
                  disabled(!state.on),
                  accessibilityLabel(`Show ${initial.displayName} on Home`),
                ]}
              />
            </Section>
          ) : null}

          <Section
            header={<SectionHeader palette={palette}>Host</SectionHeader>}
            modifiers={[listRowBackground(palette.rowSurface)]}>
            <Field palette={palette} label="Name" placeholder="Mac mini" error={errors.displayName}>
              <TextField
                text={displayName}
                placeholder="Mac mini"
                modifiers={[
                  textInputAutocapitalization('never'),
                  accessibilityLabel('Name'),
                ]}
              />
            </Field>

            <Field palette={palette} label="IP or Hostname" error={errors.address}>
              <TextField
                text={address}
                placeholder="server.local or 100.64.0.10"
                modifiers={[
                  font({ textStyle: 'body', design: 'monospaced' }),
                  keyboardType('url'),
                  textInputAutocapitalization('never'),
                  autocorrectionDisabled(),
                  accessibilityLabel('Address'),
                ]}
              />
            </Field>

            <Field palette={palette} label="Port" error={errors.port}>
              <TextField
                text={port}
                placeholder="22"
                modifiers={[
                  font({ textStyle: 'body', design: 'monospaced' }),
                  keyboardType('numeric'),
                  accessibilityLabel('Port'),
                ]}
              />
            </Field>

            <Field palette={palette} label="User" error={errors.username}>
              <TextField
                text={username}
                placeholder="ubuntu"
                modifiers={[
                  font({ textStyle: 'body', design: 'monospaced' }),
                  textInputAutocapitalization('never'),
                  autocorrectionDisabled(),
                  accessibilityLabel('User'),
                ]}
              />
            </Field>
          </Section>

          <Section
            header={<SectionHeader palette={palette}>Authentication</SectionHeader>}
            modifiers={[listRowBackground(palette.rowSurface)]}>
            <Picker
              label=""
              selection={identityKind}
              onSelectionChange={(next) => setIdentityKind(next as IdentityKind)}
              modifiers={[pickerStyle('segmented')]}>
              <Text modifiers={[tag('password')]}>Password</Text>
              <Text modifiers={[tag('privateKey')]}>Private Key</Text>
            </Picker>

            {identityKind === 'password' ? (
              <Field palette={palette} label="Password" error={errors.password}>
                <SecureField
                  text={password}
                  placeholder={keptPlaceholder ?? 'Required'}
                  modifiers={[accessibilityLabel('Password')]}
                />
              </Field>
            ) : (
              <Field palette={palette} label="Private Key" error={errors.privateKeyPem}>
                <TextField
                  text={privateKeyPem}
                  placeholder={keptPlaceholder ?? 'Paste the key'}
                  axis="vertical"
                  modifiers={[
                    font({ textStyle: 'caption', design: 'monospaced' }),
                    lineLimit(6),
                    textInputAutocapitalization('never'),
                    autocorrectionDisabled(),
                    accessibilityLabel('Private key'),
                  ]}
                />
              </Field>
            )}
          </Section>

          {tailnetAvailable ? (
            <Section
              header={<SectionHeader palette={palette}>Network</SectionHeader>}
              footer={
                <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
                  Reach this Host through Muxify&apos;s own Tailscale, signed in under Settings ›
                  Tailscale. The Tailscale app and its VPN are not needed. Use the Host&apos;s
                  tailnet address or MagicDNS name.
                </Text>
              }
              modifiers={[listRowBackground(palette.rowSurface)]}>
              <Toggle
                label="Connect over Tailscale"
                isOn={overTailscale}
                onIsOnChange={setOverTailscale}
                modifiers={[tint(palette.controlAccent), accessibilityLabel('Connect over Tailscale')]}
              />
            </Section>
          ) : null}

          <Section
            header={<SectionHeader palette={palette}>tmux</SectionHeader>}
            footer={
              <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
                Only needed when tmux is not on the Host&apos;s non-interactive PATH.
              </Text>
            }
            modifiers={[listRowBackground(palette.rowSurface)]}>
            <Field palette={palette} label="Executable Path (Optional)" error={errors.tmuxExecutablePath}>
              <TextField
                text={tmuxExecutablePath}
                placeholder="/absolute/path/to/tmux"
                modifiers={[
                  font({ textStyle: 'body', design: 'monospaced' }),
                  keyboardType('url'),
                  textInputAutocapitalization('never'),
                  autocorrectionDisabled(),
                  accessibilityLabel('tmux path'),
                ]}
              />
            </Field>
          </Section>

          {hostId ? (
            <Section modifiers={[listRowBackground(palette.rowSurface)]}>
              <Button
                label="Delete Host"
                role="destructive"
                onPress={() => deleteHost({ id: hostId, displayName: initial.displayName }, { deleted: () => router.back() })}
                modifiers={[frame({ maxWidth: 3000 }), foregroundColor(palette.destructive)]}
              />
            </Section>
          ) : null}
        </Form>
      </Host>
    </View>
  );
}

/**
 * A labelled row: the field's name above it in small caps-weight grey, the
 * input under it, and whatever is wrong with it below that.
 *
 * The label sits above rather than beside because these values are long — an
 * address or a key path beside a label has nowhere to go on a phone.
 */
function Field({
  label,
  error,
  palette,
  children,
}: {
  label: string;
  placeholder?: string;
  error?: string;
  palette: Appearance;
  children: React.ReactNode;
}) {
  return (
    <VStack spacing={6} alignment="leading" modifiers={[frame({ maxWidth: 3000 })]}>
      <Text
        modifiers={[
          font({ textStyle: 'footnote', weight: 'semibold' }),
          foregroundColor(palette.secondaryLabel),
        ]}>
        {label}
      </Text>
      {children}
      {error !== undefined ? (
        <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.destructive)]}>
          {error}
        </Text>
      ) : null}
    </VStack>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
