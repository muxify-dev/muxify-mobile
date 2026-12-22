import { Stack } from 'expo-router';

import { copyLink, openInSafari, safariCanOpen, shareLink } from '@/browser/link-actions';
import type { Raise } from '@/hooks/use-raised-notices';

/**
 * The ⋯ menu of the Web View, a toolbar item of its screen: what the user can
 * do with the page on screen, other than read it. `url` is the address the
 * page has now, which a link in the page can have moved from the Tab's. Its
 * items are the link actions of `link-actions.ts`.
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
  return (
    <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Page Options">
      <Stack.Toolbar.Label>Page</Stack.Toolbar.Label>
      <Stack.Toolbar.MenuAction icon="doc.on.doc" onPress={() => copyLink(url, raise)}>Copy Link</Stack.Toolbar.MenuAction>
      <Stack.Toolbar.MenuAction icon="square.and.arrow.up" onPress={() => shareLink(url)}>Share…</Stack.Toolbar.MenuAction>
      <Stack.Toolbar.MenuAction icon="safari" disabled={!safariCanOpen(url)} onPress={() => openInSafari(url, raise)}>Open in Safari</Stack.Toolbar.MenuAction>
      <Stack.Toolbar.Menu inline>
        <Stack.Toolbar.MenuAction icon="gearshape" onPress={openSettings}>Settings</Stack.Toolbar.MenuAction>
      </Stack.Toolbar.Menu>
    </Stack.Toolbar.Menu>
  );
}
