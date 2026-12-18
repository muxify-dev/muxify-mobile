const PLAIN = /^[A-Za-z0-9/._\-+@%,:=]+$/;

/**
 * A path as one word at a shell's prompt, as the Mac's Paste Path types it:
 * bare when the shell reads it as it is, else in single quotes. A quote or a
 * backslash in the path goes in double quotes of its own, so fish reads the
 * word the same as a POSIX shell.
 */
export function shellWord(path: string): string {
  if (PLAIN.test(path)) return path;
  return `'${path.replace(/'/g, `'"'"'`).replace(/\\/g, `'"\\\\"'`)}'`;
}
