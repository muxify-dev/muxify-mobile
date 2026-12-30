import { Button, HStack, Spacer, Text } from '@expo/ui/swift-ui';
import { accessibilityLabel, font, foregroundColor, frame, lineLimit } from '@expo/ui/swift-ui/modifiers';
import { useEffect, useRef, useState } from 'react';
import { PlatformColor } from 'react-native';

import type { Appearance } from '@/constants/app-theme';
import { systemClock, type Timer } from '@/lib/clock';

import { SectionHeader } from './section-header';

export function ReadHeader({ children, palette, doing, pending, error, retry, search = false }: {
  children: string;
  palette: Appearance;
  doing: string;
  pending: boolean;
  error?: string;
  retry: () => void;
  search?: boolean;
}) {
  const [minimum, setMinimum] = useState(false);
  const [slow, setSlow] = useState(false);
  const timer = useRef<Timer | null>(null);
  useEffect(() => () => systemClock.cancel(timer.current), []);
  const running = minimum || (pending && !!error);
  useEffect(() => {
    if (!running) return;
    const later = systemClock.after(8000, () => setSlow(true));
    return () => { systemClock.cancel(later); setSlow(false); };
  }, [running]);
  const tryAgain = () => {
    if (pending || timer.current !== null) return;
    setMinimum(true);
    timer.current = systemClock.after(1000, () => {
      timer.current = null;
      setMinimum(false);
    });
    retry();
  };
  const progress = search ? (slow ? 'Still searching…' : 'Searching…') : (slow ? 'Still trying…' : 'Trying again…');
  const working = running ? progress : pending ? doing : null;
  const line = [font({ textStyle: 'footnote' }), lineLimit(1)];
  return (
    <HStack modifiers={[frame({ height: 22 })]}>
      <SectionHeader palette={palette}>{children}</SectionHeader>
      <Spacer />
      {working ? (
        <Text modifiers={[...line, foregroundColor(PlatformColor('systemOrange'))]}>{working}</Text>
      ) : error ? (
        <Button label="Try again" onPress={tryAgain}
          modifiers={[...line, foregroundColor(palette.destructive), accessibilityLabel(`${error} · Try again`)]} />
      ) : null}
    </HStack>
  );
}
