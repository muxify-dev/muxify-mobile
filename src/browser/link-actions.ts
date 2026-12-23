import * as Clipboard from 'expo-clipboard';
import { Linking, Share } from 'react-native';

import { reachability } from '@/browser/tabs';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import type { LinkAction } from '@/chat/chat-list-contract';
import type { Raise } from '@/hooks/use-raised-notices';
import { describeError } from '@/lib/describe-error';

const say = speakingAs(deviceLog(), 'browser');

/**
 * What the user can do with a link, other than open it in the app: the same
 * actions wherever the link shows. A copy ends as a Note, a failure as an
 * Event (ADR 0060).
 */

export function copyLink(url: string, raise: Pick<Raise, 'tell' | 'fail'>): void {
  void Clipboard.setStringAsync(url).then(
    () => raise.tell('Link copied'),
    (error: unknown) => {
      say(`could not copy ${url}: ${describeError(error)}`);
      raise.fail({ title: 'Could not copy the link', reason: describeError(error) });
    },
  );
}

export function shareLink(url: string): void {
  Share.share({ url }).catch((error: unknown) => say(`could not share ${url}: ${describeError(error)}`));
}

export function openInSafari(url: string, raise: Pick<Raise, 'fail'>): void {
  Linking.openURL(url).catch((error: unknown) => raise.fail({ title: 'Could not open Safari', reason: describeError(error) }));
}

/** Runs one item of a link's menu, other than Open, which goes through the Link Rule. */
export function runLinkAction(url: string, action: LinkAction, raise: Pick<Raise, 'tell' | 'fail'>): void {
  if (action === 'copy') copyLink(url, raise);
  else if (action === 'share') shareLink(url);
  else openInSafari(url, raise);
}

/**
 * Whether Safari can open the link. A Host-only address cannot: Safari is on
 * the phone, and such an address is the phone, or a network the phone is not on.
 */
export function safariCanOpen(url: string): boolean {
  return reachability(url) !== 'hostLocal';
}
