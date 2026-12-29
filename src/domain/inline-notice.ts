/** A message that takes the place of the usual words on one line. */
export type InlineNotice = { kind: 'busy'; key: string; text: string; since: number };
