import { base64ToBytes } from '@/lib/base64';
import { bytesToUtf8 } from '@/lib/utf8';

const START = '\x1b]52;';
/** A copy of more than this is not text for a phone, and tmux can send any amount. */
const MAX_BASE64 = 4 * 1024 * 1024;

/**
 * Finds the text that tmux puts on the clipboard of its terminal: `ESC ] 52 ; <which> ; <base64>`, ended by BEL or
 * `ESC \`. One copy can come in many chunks.
 */
export function createCopiedText(onCopied: (text: string) => void) {
  let matched = 0;
  let body: number[] | null = null;
  return {
    read(bytes: Uint8Array): void {
      for (const byte of bytes) {
        if (body === null) {
          if (byte === START.charCodeAt(matched)) matched += 1;
          else matched = byte === START.charCodeAt(0) ? 1 : 0;
          if (matched < START.length) continue;
          matched = 0;
          body = [];
        } else if (byte === 0x07 || byte === 0x1b) {
          const text = textOf(body);
          body = null;
          matched = byte === 0x1b ? 1 : 0;
          if (text !== null) onCopied(text);
        } else {
          body.push(byte);
          if (body.length > MAX_BASE64) body = null;
        }
      }
    },
  };
}

function textOf(body: readonly number[]): string | null {
  const base64 = Uint8Array.from(body.slice(body.indexOf(0x3b) + 1));
  // `?` asks for the clipboard, and no one answers it.
  if (base64.length === 0 || base64[0] === 0x3f) return null;
  try {
    return bytesToUtf8(base64ToBytes(bytesToUtf8(base64)));
  } catch {
    return null;
  }
}
