import { requireOptionalNativeModule } from 'expo';
import { AppState, Platform } from 'react-native';

import { systemClock, type Clock } from '@/lib/clock';

import { deviceLog } from './device-log';

/** A tick this much later than its second means the JS thread was busy. */
const LATE_MS = 3000;

/**
 * Reports a busy JS thread: a timer each second, and a tick that comes more
 * than 3 s late says how long the thread did not run it. The native side of
 * MuxifyDiagnostics reports the main thread and the whole process the same
 * way, so a freeze names which of the three stopped. `isActive` keeps a
 * suspended app in the background from counting as late.
 */
export function watchJsThread(clock: Clock, record: (text: string) => void, isActive: () => boolean) {
  let last = clock.now();
  const tick = () => {
    const now = clock.now();
    if (isActive() && now - last > LATE_MS) record(`JS thread late by ${((now - last - 1000) / 1000).toFixed(1)} s`);
    last = now;
    clock.after(1000, tick);
  };
  clock.after(1000, tick);
}

interface NativeStalls {
  addListener(event: 'onStall', listener: (event: { text: string }) => void): unknown;
}

/** Starts the three stall reports for the app's Log. */
export function startStallWatch() {
  const record = (text: string) => deviceLog().record('app', text);
  watchJsThread(systemClock, record, () => AppState.currentState === 'active');
  const native = Platform.OS === 'ios' ? requireOptionalNativeModule<NativeStalls>('MuxifyDiagnostics') : null;
  native?.addListener('onStall', (event) => record(event.text));
}
