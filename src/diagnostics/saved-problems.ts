import { File, Paths } from 'expo-file-system';
import { AppState } from 'react-native';

import { appLinkFaults } from '@/ssh/link-faults/link-faults';
import { menu } from '@/ssh/link-faults/menu';

import { deviceLog } from './device-log';

/** Run before the first Attach. A background app can miss the timer for the end of a Test. */
export function restoreProblems() {
  const file = () => new File(Paths.document, 'muxify-link-faults.json');
  menu.load({
    read() {
      const saved = file();
      return saved.exists ? saved.textSync() : null;
    },
    write(text) {
      const saved = file();
      if (text === null) {
        if (saved.exists) saved.delete();
        return;
      }
      if (!saved.exists) saved.create();
      saved.writeSync(text);
    },
  }, line => deviceLog().record('diagnostics', line));
  return AppState.addEventListener('change', () => appLinkFaults().refresh());
}
