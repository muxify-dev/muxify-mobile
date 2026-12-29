import { useSyncExternalStore } from 'react';

import { systemClock } from '@/lib/clock';

import { appLinkFaults } from './link-faults';
import { problemMenu } from './problem-menu';

export const menu = problemMenu(appLinkFaults(), systemClock);

export function useProblemMenu() {
  return useSyncExternalStore(menu.subscribe, menu.snapshot);
}
