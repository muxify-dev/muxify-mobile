import { deviceLog } from './device-log';
import { createScrollLog, type ScrollLog } from './scroll-log';

let scrollLog: ScrollLog | undefined;

/** The app's one scroll log, over the device Log. The Settings provider switches it. */
export function deviceScrollLog(): ScrollLog {
  scrollLog ??= createScrollLog(deviceLog());
  return scrollLog;
}
