import * as Clipboard from 'expo-clipboard';
import { Stack } from 'expo-router';
import { Linking, Share } from 'react-native';

import { reachability } from '@/browser/tabs';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import type { Raise } from '@/hooks/use-raised-notices';
import { describeError } from '@/lib/describe-error';

const say = speakingAs(deviceLog(), 'browser');

/**
 * The ⋯ menu of the Web View, a toolbar item of its screen: what the user can
 * do with the page on screen, other than read it. `url` is the address the
 * page has now, which a link in the page can have moved from the Tab's. A copy
 * ends as a Note, a failure as an Event (ADR 0060).
 *
 * Open in Safari is off for a Host-only address: Safari is on the phone, and
 * such an address is the phone, or a network the phone is not on.
 *
 * A function and not a component: Stack.Toolbar keeps only children whose
 * type is its own item, and drops a wrapper component with a warning.
 */
export function pageOptionsMenu({ url, raise, openSettings }: {
  url: string;
  raise: Pick<Raise, 'tell' | 'fail'>;
  /** The last item, as in every ⋯ menu: it pushes Settings over the page. */
  openSettings: () => void;
}) {
  const copy = () => {
    void Clipboard.setStringAsync(url).then(
      () => raise.tell('Link copied'),
      (error: unknown) => {
        say(`could not copy ${url}: ${describeError(error)}`);
        raise.fail({ title: 'Could not copy the link', reason: describeError(error) });
      },
    );
  };
  const share = () => {
    Share.share({ url }).catch((error: unknown) => say(`could not share ${url}: ${describeError(error)}`));
  };
  const openInSafari = () => {
    Linking.openURL(url).catch((error: unknown) => raise.fail({ title: 'Could not open Safari', reason: describeError(error) }));
  };
  return (
    <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Page Options">
      <Stack.Toolbar.Label>Page</Stack.Toolbar.Label>
      <Stack.Toolbar.MenuAction icon="doc.on.doc" onPress={copy}>Copy Link</Stack.Toolbar.MenuAction>
      <Stack.Toolbar.MenuAction icon="square.and.arrow.up" onPress={share}>Share…</Stack.Toolbar.MenuAction>
      <Stack.Toolbar.MenuAction icon="safari" disabled={reachability(url) === 'hostLocal'} onPress={openInSafari}>Open in Safari</Stack.Toolbar.MenuAction>
      <Stack.Toolbar.Menu inline>
        <Stack.Toolbar.MenuAction icon="gearshape" onPress={openSettings}>Settings</Stack.Toolbar.MenuAction>
      </Stack.Toolbar.Menu>
    </Stack.Toolbar.Menu>
  );
}
