import { useCallback, useEffect, useRef, useState } from 'react';
import { PlatformColor } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { systemClock, type Timer } from '@/lib/clock';

/** Only the item that started a copy shows its result. */
export function useCopyResult() {
  const [result, setResult] = useState<{ id: string; ok: boolean } | null>(null);
  const last = useRef(0);
  const timer = useRef<Timer>(null);
  useEffect(() => () => {
    last.current++;
    systemClock.cancel(timer.current);
  }, []);
  const copy = useCallback(async (id: string, text: string) => {
    const attempt = ++last.current;
    const ok = await Clipboard.setStringAsync(text).catch(() => false);
    if (attempt !== last.current) return;
    systemClock.cancel(timer.current);
    setResult({ id, ok });
    timer.current = systemClock.after(4000, () => setResult(null));
  }, []);
  return {
    copy,
    feedback: (id: string) => result?.id === id ? {
      text: result.ok ? 'Log copied' : 'Copy failed',
      color: PlatformColor(result.ok ? 'systemBlue' : 'systemRed'),
      icon: result.ok ? 'checkmark' as const : 'exclamationmark.triangle' as const,
    } : null,
  };
}
