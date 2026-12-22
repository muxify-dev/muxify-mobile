/** @jest-environment node */
import { join } from 'path';

import { ESLint } from 'eslint';

/**
 * The lint rule of the Handoff (`eslint.config.js`, R8): outside `src/composer/handoff.ts`, no code makes a Draft
 * message or writes the input's text into a Draft, so the text has one owner. The "before" code is how the Composer
 * wrote the input's text before this PR.
 */
const root = join(__dirname, '..', '..');
const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: require(join(root, 'eslint.config.js')) });
const FIX = 'The input text is the Handoff';

async function errors(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(root, filePath) });
  return result!.messages.filter((m) => m.ruleId === 'muxify/handoff').map((m) => `${m.line}: ${m.message}`);
}

const BEFORE: Record<string, string> = {
  'change(paneId, { text }) (the Composer edit)': "export const edit = (change: any, paneId: string, text: string) => change(paneId, { text });\n",
  'change with the text of a hand-back': "export const back = (change: any, paneId: string, back: any) => change(paneId, { text: back.text, attachments: back.attachments });\n",
  'a hand-made Draft message (inInput)': "export const inInput = (draft: any) => ({ at: 'draft', text: draft.text, attachments: draft.attachments });\n",
};

describe('the Handoff lint rule', () => {
  it.each(Object.entries(BEFORE))('fails %s outside handoff.ts', async (_name, code) => {
    expect(await errors('src/composer/composer.ts', code)).not.toEqual([]);
  });

  it('fails a writer in any folder of src', async () => {
    expect(await errors('src/hooks/use-thing.ts', BEFORE['a hand-made Draft message (inInput)']!)).not.toEqual([]);
  });

  it('names the fix', async () => {
    const [message] = await errors('src/composer/composer.ts', BEFORE['change(paneId, { text }) (the Composer edit)']!);
    expect(message).toContain(FIX);
    expect(message).toContain('setInput');
  });

  it('lets handoff.ts and tests make a Draft message', async () => {
    const code = BEFORE['a hand-made Draft message (inInput)']!;
    expect(await errors('src/composer/handoff.ts', code)).toEqual([]);
    expect(await errors('src/composer/handoff.test.ts', code)).toEqual([]);
  });

  it('does not flag a change of the phase, a message or another object with a text', async () => {
    expect(await errors('src/composer/composer.ts', "export const f = (change: any) => change('p', { message: 'x' });\n")).toEqual([]);
    expect(await errors('src/hooks/use-thing.ts', "export const g = () => ({ at: 'pending', text: 'x' });\n")).toEqual([]);
  });
});
