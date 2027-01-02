import type { Key } from '@/outbox/key-lane';

import { createKeyReader, keyNameOf, type KeyTables } from './key-bindings';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (value: string): Key => ({ kind: 'text', bytes: [...bytes(value)], gesture: false });
const ctrl = (key: string): Key => ({ kind: 'key', key: { key, ctrl: true, alt: false, shift: false } });
const alt = (key: string): Key => ({ kind: 'key', key: { key, ctrl: false, alt: true, shift: false } });

const TABLES: KeyTables = {
  listKeys: [
    'bind-key    -T prefix c       new-window',
    'bind-key    -T prefix s       choose-tree -Zs',
    'bind-key    -T prefix C-b     send-prefix',
    'bind-key -r -T prefix Up      select-pane -U',
    'bind-key    -T root   M-h     select-pane -L',
  ].join('\n'),
  options: ['C-b', 'None', '2000', '500', '0', 'root'],
};

function reader() {
  const keys = createKeyReader();
  keys.load(TABLES);
  return (key: Key, now = 0, pane = '%1') => keys.read(key, pane, now);
}

describe('the name of the key that bytes are', () => {
  it.each([
    ['s', 's'], [' ', 'Space'], ['%', '%'], ['é', 'é'], ['\r', 'Enter'], ['\t', 'Tab'], ['\x7f', 'BSpace'], ['\x1b', 'Escape'],
    ['\x02', 'C-b'], ['\x00', 'C-Space'], ['\x1bh', 'M-h'], ['\x1b\x02', 'C-M-b'], ['\x1b[A', 'Up'], ['\x1bOD', 'Left'],
    ['\x1b[1;5C', 'C-Right'], ['\x1b[1;4A', 'M-S-Up'], ['\x1b[Z', 'BTab'], ['\x1b[5~', 'PPage'], ['\x1b[3;5~', 'C-DC'], ['\x1b[15~', 'F5'],
  ])('%j is %s', (typed, name) => expect(keyNameOf(bytes(typed))).toBe(name));

  it.each(['ls', 'привет', '', '\x1b[99~', '\x1b[?1;2c'])('%j is no one key', (typed) => expect(keyNameOf(bytes(typed))).toBeNull());
});

describe('reading keys by the key tables of a Host', () => {
  it('gives every key to the program until the tables are there', () => {
    expect(createKeyReader().read(ctrl('b'), '%1', 0)).toEqual({ kind: 'plain' });
  });

  it('gives the prefix and the key after it to tmux as one binding', () => {
    const read = reader();
    expect(read(ctrl('b'))).toEqual({ kind: 'waits' });
    expect(read(text('c'), 100)).toEqual({ kind: 'binding', keys: ['C-b', 'c'] });
    expect(read(text('c'), 200)).toEqual({ kind: 'plain' });
  });

  it('gives a key with no binding after the prefix to tmux, which drops it', () => {
    const read = reader();
    read(ctrl('b'));
    expect(read(text('y'), 100)).toEqual({ kind: 'binding', keys: ['C-b', 'y'] });
  });

  it('names a binding of the root table, and leaves a swiped word and Enter to the program', () => {
    const read = reader();
    expect(read(alt('h'))).toEqual({ kind: 'binding', keys: ['M-h'] });
    expect(read(text('\x1bh'))).toEqual({ kind: 'binding', keys: ['M-h'] });
    expect(read(text('hello'))).toEqual({ kind: 'plain' });
    expect(read(text('\r'))).toEqual({ kind: 'plain' });
  });

  it('says so when a binding opens a screen', () => {
    const read = reader();
    read(ctrl('b'));
    expect(read(text('s'), 100)).toEqual({ kind: 'screen', command: expect.stringContaining('choose-tree') });
    expect(read(text('s'), 200)).toEqual({ kind: 'plain' });
  });

  it('repeats a binding inside repeat-time, with no prefix', () => {
    const read = reader();
    read(ctrl('b'));
    expect(read(text('\x1b[A'), 100)).toEqual({ kind: 'binding', keys: ['C-b', 'Up'] });
    expect(read(text('\x1b[A'), 500)).toEqual({ kind: 'binding', keys: ['Up'] });
    expect(read(text('\x1b[A'), 1100)).toEqual({ kind: 'plain' });
  });

  it.each([
    ['prefix-timeout passed', (read: ReturnType<typeof reader>) => read(text('c'), 2001)],
    ['the next key is for another Pane', (read: ReturnType<typeof reader>) => read(text('c'), 100, '%2')],
    ['a paste came between', (read: ReturnType<typeof reader>) => {
      read({ kind: 'paste', text: 'c', message: null }, 50);
      return read(text('c'), 100);
    }],
  ])('forgets the prefix when %s', (_, next) => {
    const read = reader();
    read(ctrl('b'));
    expect(next(read)).toEqual({ kind: 'plain' });
  });
});
