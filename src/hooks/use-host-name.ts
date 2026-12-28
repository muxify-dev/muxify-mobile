import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { nameOfHost } from '@/domain/host-mark';
import { deviceHostStore } from '@/storage/device-store';

/** The Host's name for a screen or a sheet of that Host, read again each time the screen has the focus. Undefined while one Host is shown. */
export function useHostName(hostId: string | undefined): string | undefined {
  const [name, setName] = useState<string | undefined>();
  useFocusEffect(
    useCallback(() => {
      let current = true;
      void deviceHostStore().load().then((records) => {
        if (current) setName(hostId === undefined ? undefined : nameOfHost(records, hostId));
      });
      return () => {
        current = false;
      };
    }, [hostId]),
  );
  return name;
}
