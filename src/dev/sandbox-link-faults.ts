import { File, Paths, type WatchSubscription } from 'expo-file-system';

import { deviceLog } from '@/diagnostics/device-log';
import { isLinkFault, type TestSettings } from '@/ssh/link-faults/catalogue';
import { appLinkFaults, type LinkFaults } from '@/ssh/link-faults/link-faults';

/** The sandbox overwrites one file. Renaming it would detach the iOS watcher. */
export function sandboxCommands(faults: LinkFaults, log: (line: string) => void) {
  let last: string | undefined;
  return (text: string) => {
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      return;
    }
    const { id, action, token, settings } = value ?? {};
    if (!isLinkFault(id) || typeof token !== 'string' || token === last) return;
    if (action === 'on') {
      const options: Partial<TestSettings> = {};
      if (typeof settings?.host === 'string') options.host = settings.host;
      if (settings?.times === 'next' || settings?.times === 'every') options.times = settings.times;
      if ([1000, 3000, 6000].includes(settings?.waitMs)) options.waitMs = settings.waitMs;
      if ([30000, 120000, 600000].includes(settings?.endsAfterMs)) options.endsAfterMs = settings.endsAfterMs;
      if ([10000, 30000, 'until-end'].includes(settings?.downMs)) options.downMs = settings.downMs;
      faults.start(id, options, 'sandbox');
    } else if (action === 'off') faults.stop(id);
    else return;
    last = token;
    log(`link fault: ${id} ${action} (set by the e2e sandbox) ${token}`);
  };
}

let watcher: WatchSubscription | undefined;

export function watchSandboxFaults() {
  if (!__DEV__ || watcher) return;
  const file = new File(Paths.document, 'muxify-e2e-link-fault.json');
  if (!file.exists || !new File(Paths.document, 'muxify-e2e.json').exists) return;
  const apply = sandboxCommands(appLinkFaults(), line => deviceLog().record('e2e', line));
  const read = () => {
    if (file.exists) apply(file.textSync());
  };
  watcher = file.watch(read);
  read();
}
