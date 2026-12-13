import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { describeError } from '@/lib/describe-error';
import { deviceHostStore } from '@/storage/device-store';
import type { PhoneTab } from '@/storage/records';

import type { LivePages } from './live-pages';

const say = speakingAs(deviceLog(), 'browser');

/**
 * Close Page for a Phone Tab: its Live Page is released, form text and scroll
 * with it, and its record is forgotten. A Web View that shows the page then
 * has nothing to show, and the Terminal Screen takes its place. A Mac Tab of
 * the same page is not touched.
 */
export function closePhoneTab(pages: LivePages, tab: Pick<PhoneTab, 'hostId' | 'owner' | 'window' | 'url'>): Promise<void> {
  const live = pages.find(tab);
  if (live) {
    say(`Close Page: releasing ${tab.url}`);
    pages.close(live.id);
  }
  return deviceHostStore().forgetPhoneTab(tab)
    .catch((error: unknown) => say(`could not forget the Phone Tab ${tab.url}: ${describeError(error)}`));
}
