/** @jest-environment node */
import { join } from 'path';

import { ESLint } from 'eslint';

/**
 * The lint rule of the Link Watch (`eslint.config.js`, R9): outside `src/tmux/link-watch.ts`, no code makes the notice
 * of a lost link, so a short drop shows nothing. The "before" code is how master made them: the Cover's wait labels
 * and a Wait over a Banner for "Reconnecting".
 */
const root = join(__dirname, '..', '..');
const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: require(join(root, 'eslint.config.js')) });

async function errors(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(root, filePath) });
  return result!.messages.filter((m) => m.ruleId === 'muxify/link-notice').map((m) => `${m.line}: ${m.message}`);
}

const BEFORE: Record<string, string> = {
  'the Cover wait labels': "export const WAIT_LABELS = { connecting: 'Connecting', reconnecting: 'Reconnecting', restoring: 'Restoring' } as const;\n",
  'a Wait titled for the reconnect': "export const wait = () => ({ kind: 'wait', key: 'cover', title: 'Reconnecting' });\n",
  'a Wait with the Host in its words': 'export const wait = (host: string) => ({ kind: \'wait\', key: \'k\', title: `Reconnecting to ${host}` });\n',
};

describe('the Link Watch lint rule', () => {
  it.each(Object.entries(BEFORE))('fails %s outside link-watch.ts', async (_name, code) => {
    expect(await errors('src/domain/cover.ts', code)).not.toEqual([]);
  });

  it('names the fix', async () => {
    const [message] = await errors('src/app/terminal.tsx', BEFORE['a Wait titled for the reconnect']!);
    expect(message).toContain('Ask the Link Watch');
    expect(message).toContain('linkNotice');
  });

  it('lets link-watch.ts and tests make one', async () => {
    const code = BEFORE['a Wait with the Host in its words']!;
    expect(await errors('src/tmux/link-watch.ts', code)).toEqual([]);
    expect(await errors('src/tmux/link-watch.test.ts', code)).toEqual([]);
  });

  it('does not flag a status label, or another wait', async () => {
    expect(await errors('src/tmux/attach-labels.ts', "export const label = (): string => { return 'Reconnecting'; };\n")).toEqual([]);
    expect(await errors('src/domain/cover.ts', "export const w = { kind: 'wait', key: 'k', title: 'Connecting' };\n")).toEqual([]);
  });
});
