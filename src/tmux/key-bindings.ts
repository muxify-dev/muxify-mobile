import type { Key } from '@/outbox/key-lane';

import { renderPress } from './key-press';
import { createPaneBindings } from '@/tmux/native-control';

/** What tmux knows of keys: the answer of `list-keys`, and the options in the order of `keyOptionsCommand`. */
export interface KeyTables {
  readonly listKeys: string;
  readonly options: readonly string[];
}

/** Where tmux's Client is after a binding ran. */
export interface Landing {
  readonly paneId: string;
  /** A mode of tmux, such as copy mode, covers the Pane. */
  readonly inMode: boolean;
}

export type KeyReading =
  /** For the program in the Pane. */
  | { readonly kind: 'plain' }
  /** The start of a sequence, such as the prefix. Nothing is sent yet. */
  | { readonly kind: 'waits' }
  /** The keys of one whole sequence, for tmux to look up in its tables. */
  | { readonly kind: 'binding'; readonly keys: readonly string[] }
  /** A binding that opens a menu, a list or a prompt, which only a Client with a terminal gets. */
  | { readonly kind: 'screen' };

const PLAIN: KeyReading = { kind: 'plain' };

const CONTROL_KEYS: Record<number, string> = {
  0x00: 'C-Space', 0x08: 'BSpace', 0x09: 'Tab', 0x0d: 'Enter', 0x1b: 'Escape',
  0x1c: 'C-\\', 0x1d: 'C-]', 0x1e: 'C-^', 0x1f: 'C-_', 0x7f: 'BSpace',
};
const CURSOR_KEYS: Record<string, string> = {
  A: 'Up', B: 'Down', C: 'Right', D: 'Left', H: 'Home', F: 'End', P: 'F1', Q: 'F2', R: 'F3', S: 'F4', Z: 'BTab',
};
const TILDE_KEYS: Record<string, string> = {
  1: 'Home', 2: 'IC', 3: 'DC', 4: 'End', 5: 'PPage', 6: 'NPage', 7: 'Home', 8: 'End',
  15: 'F5', 17: 'F6', 18: 'F7', 19: 'F8', 20: 'F9', 21: 'F10', 23: 'F11', 24: 'F12',
};

/** tmux's name for the one key that these bytes are, or null for text: a swiped word, or a sequence that no key sends. */
export function keyNameOf(bytes: Uint8Array): string | null {
  const text = new TextDecoder().decode(bytes);
  const characters = Array.from(text);
  if (characters.length === 1) return characterKey(text);
  if (characters.length === 2 && characters[0] === '\x1b' && characters[1] !== '\x1b') {
    const key = characterKey(characters[1]);
    return key === null ? null : key.startsWith('C-') ? `C-M-${key.slice(2)}` : `M-${key}`;
  }
  const match = /^\x1b(?:O|\[)(?:1;(\d))?([ABCDHFPQRSZ])$/.exec(text) ?? /^\x1b\[(?:(\d+)(?:;(\d))?)~$/.exec(text);
  if (match === null) return null;
  const tilde = text.endsWith('~');
  const key = tilde ? TILDE_KEYS[match[1]] : CURSOR_KEYS[match[2]];
  if (key === undefined) return null;
  const held = Number((tilde ? match[2] : match[1]) ?? 1) - 1;
  return `${held & 4 ? 'C-' : ''}${held & 2 ? 'M-' : ''}${held & 1 ? 'S-' : ''}${key}`;
}

function characterKey(character: string): string | null {
  const code = character.codePointAt(0) ?? 0;
  if (CONTROL_KEYS[code] !== undefined) return CONTROL_KEYS[code];
  if (code < 0x20) return `C-${String.fromCharCode(code + 0x60)}`;
  if (character === ' ') return 'Space';
  return character === '\ufffd' ? null : character;
}

function nameOf(key: Key): string | null {
  switch (key.kind) {
    case 'text':
      return key.gesture ? null : keyNameOf(Uint8Array.from(key.bytes));
    case 'key': {
      if (typeof key.key === 'string') return key.key;
      const press = renderPress(key.key, 'extended');
      return 'key' in press ? press.key : null;
    }
    case 'paste':
    case 'clear':
    case 'binding':
      return null;
  }
}

/** Reads typed keys by a Host's own tmux key tables, as a tmux Client does. Until it has tables, every key is plain. */
export function createKeyReader() {
  const bindings = createPaneBindings();
  let loaded = false;
  const forget = () => void bindings.step('{"kind":"forget"}');
  return {
    load(tables: KeyTables): void {
      bindings.step(JSON.stringify({ kind: 'tables', ...tables }));
      loaded = true;
    },
    read(key: Key, paneId: string, now: number): KeyReading {
      if (!loaded) return PLAIN;
      const name = nameOf(key);
      if (name === null) {
        // Text and a paste end a sequence, so they never become a command.
        forget();
        return PLAIN;
      }
      return JSON.parse(bindings.step(JSON.stringify({ kind: 'key', name, paneId, now }))) as KeyReading;
    },
    /** The start of a sequence does not wait for a key any more. */
    forget,
  };
}
