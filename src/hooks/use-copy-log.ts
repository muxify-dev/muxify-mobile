import { useCallback } from 'react';

import { describeApp, describeDevice, deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { renderReport } from '@/diagnostics/report';
import { systemClock } from '@/lib/clock';
import { useAttachState, useCurrentAttach } from '@/tmux/attach-context';

import { useCopyResult } from './use-copy-result';

const say = speakingAs(deviceLog(), 'host');

/**
 * Puts the Log on the clipboard, for pasting wherever the problem is being
 * looked at. The report's head describes the Attach as it stands, so a Log
 * copied with a Session still attached says what state it was left in. See
 * ADR 0010.
 *
 * `from` names the place that offered Copy log, so the Log's last line says
 * where it was carried out from.
 */
export function useCopyLog(from: string) {
  const { copy, feedback } = useCopyResult();
  const attach = useCurrentAttach();
  const attachState = useAttachState(attach);

  const copyLog = useCallback((id: string) => {
    const book = deviceLog();
    say(`Log copied from ${from}`);
    const text = renderReport(book, {
      app: describeApp(),
      device: describeDevice(),
      now: systemClock.now(),
      attached: attach && attachState ? { hostName: attach.hostName, state: attachState } : null,
    });
    void copy(id, text);
  }, [attach, attachState, from, copy]);
  return { copyLog, feedback };
}
