import { useFocusEffect } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useRef, useState } from 'react';

import { Button, LabeledContent, Section, Text } from '@expo/ui/swift-ui';
import { accessibilityLabel, font, foregroundColor, listRowBackground } from '@expo/ui/swift-ui/modifiers';

import { SectionHeader } from '@/components/section-header';
import type { Appearance } from '@/constants/app-theme';
import { systemClock, type Timer } from '@/lib/clock';
import {
  tailnetAvailable,
  tailnetLogin,
  tailnetLogout,
  tailnetStatus,
  type TailnetStatus,
} from '@/tailnet/tailnet';

const POLL_MS = 1_000;
const AUTH_URL_WAIT_MS = 20_000;

/**
 * Settings › Tailscale: signs Muxify's own Tailscale node in and out. The node
 * carries only the Connections of Hosts with "Connect over Tailscale" on.
 */
export function TailscaleSection({ palette }: { palette: Appearance }) {
  const [status, setStatus] = useState<TailnetStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const browserOpen = useRef(false);

  const refresh = useCallback(async () => {
    const next = await tailnetStatus().catch((e: Error): TailnetStatus => ({
      state: 'Off',
      error: e.message,
      signedInBefore: false,
    }));
    setStatus(next);
    // Signed in: close the sign-in page instead of leaving the user on it.
    if (next.state === 'Running' && browserOpen.current) {
      browserOpen.current = false;
      WebBrowser.dismissBrowser().catch(() => {});
    }
    return next;
  }, []);

  // Only while Settings is on screen, not under a pushed screen.
  useFocusEffect(
    useCallback(() => {
      if (!tailnetAvailable) return;
      let timer: Timer = systemClock.after(0, function poll() {
        void refresh();
        timer = systemClock.after(POLL_MS, poll);
      });
      return () => systemClock.cancel(timer);
    }, [refresh]),
  );

  const signIn = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await tailnetLogin();
      const deadline = systemClock.now() + AUTH_URL_WAIT_MS;
      let current = await refresh();
      while (!current.authUrl && current.state !== 'Running' && systemClock.now() < deadline) {
        await new Promise<void>((resolve) => systemClock.after(300, resolve));
        current = await refresh();
      }
      if (current.state === 'Running') return;
      if (!current.authUrl) throw new Error('Tailscale did not offer a sign-in page. Try again.');
      browserOpen.current = true;
      await WebBrowser.openBrowserAsync(current.authUrl);
      browserOpen.current = false;
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  const signOut = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await tailnetLogout();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [busy, refresh]);

  if (!tailnetAvailable) return null;

  const state = status?.state ?? 'Off';
  // Also while a signed-in node is coming up, or failed to: a way out.
  const signedIn = state === 'Running' || state === 'NeedsMachineAuth' || status?.signedInBefore === true;
  // Sign in only to a node that waits for it: pressing it on a node that is
  // still coming up would make a signed-in node sign in again.
  const canSignIn =
    state === 'NeedsLogin' || (!status?.signedInBefore && ['Off', 'NoState', 'Stopped'].includes(state));
  const note = (text: string) => (
    <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>{text}</Text>
  );

  return (
    <Section
      header={<SectionHeader palette={palette}>Tailscale</SectionHeader>}
      footer={note(
        error ??
          'Muxify joins your tailnet by itself, only for Hosts with "Connect over Tailscale" ' +
            'on. The rest of the phone stays off the tailnet; the Tailscale app is not needed.',
      )}
      modifiers={[listRowBackground(palette.rowSurface)]}>
      <LabeledContent label="Status">
        <Text modifiers={[foregroundColor(palette.secondaryLabel)]}>
          {canSignIn ? 'Not signed in' : describe(state)}
        </Text>
      </LabeledContent>
      {state === 'Running' ? (
        <>
          {status?.loginName ? (
            <LabeledContent label="Account">
              <Text modifiers={[foregroundColor(palette.secondaryLabel)]}>{status.loginName}</Text>
            </LabeledContent>
          ) : null}
          {status?.name ? (
            <LabeledContent label="This device">
              <Text modifiers={[foregroundColor(palette.secondaryLabel)]}>
                {status.name.replace(/\.$/, '')}
              </Text>
            </LabeledContent>
          ) : null}
          {status?.ips?.[0] ? (
            <LabeledContent label="Address">
              <Text modifiers={[foregroundColor(palette.secondaryLabel)]}>{status.ips[0]}</Text>
            </LabeledContent>
          ) : null}
        </>
      ) : null}
      {canSignIn ? (
        <Button
          label={busy ? 'Opening sign-in…' : 'Sign in to Tailscale'}
          systemImage="person.badge.key"
          onPress={() => void (busy ? undefined : signIn())}
          modifiers={[accessibilityLabel('Sign in to Tailscale')]}
        />
      ) : signedIn ? (
        <Button
          label={busy ? 'Signing out…' : 'Sign out'}
          role="destructive"
          onPress={() => void signOut()}
          modifiers={[accessibilityLabel('Sign out of Tailscale')]}
        />
      ) : null}
    </Section>
  );
}

function describe(state: TailnetStatus['state']): string {
  switch (state) {
    case 'Running':
      return 'Connected';
    case 'Starting':
      return 'Connecting…';
    case 'NeedsMachineAuth':
      return 'Waiting for admin approval';
    default:
      return 'Connecting…';
  }
}
