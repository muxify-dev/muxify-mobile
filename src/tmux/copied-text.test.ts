import { bytesToBase64 } from '@/lib/base64';

import { createCopiedText } from './copied-text';

const bytes = (text: string) => new TextEncoder().encode(text);
const copy = (text: string, end = '\x07') => `\x1b]52;;${bytesToBase64(bytes(text))}${end}`;

function read(...chunks: string[]): string[] {
  const copied: string[] = [];
  const reader = createCopiedText((text) => void copied.push(text));
  for (const chunk of chunks) reader.read(bytes(chunk));
  return copied;
}

describe('createCopiedText', () => {
  it('finds a copy between other output, with either end', () => {
    expect(read(`\x1b[2Jone${copy('héllo\nworld')}two${copy('b', '\x1b\\')}three`)).toEqual(['héllo\nworld', 'b']);
  });

  it('finds a copy that comes in parts of one byte', () => {
    expect(read(...Array.from(copy('in parts')))).toEqual(['in parts']);
  });

  it('finds a copy after an escape that only starts like one', () => {
    expect(read(`\x1b\x1b]5\x1b]52;c;${bytesToBase64(bytes('x'))}\x07`)).toEqual(['x']);
  });

  it('copies nothing for a question, an empty copy or text that is not base64', () => {
    expect(read('\x1b]52;c;?\x07', '\x1b]52;;\x07', '\x1b]52;;*\x07')).toEqual([]);
  });

  it('leaves out a copy that is too long, and finds the next one', () => {
    expect(read(`\x1b]52;;${'A'.repeat(4 * 1024 * 1024 + 1)}\x07`, copy('next'))).toEqual(['next']);
  });
});
