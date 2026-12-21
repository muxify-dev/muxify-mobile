/** @jest-environment node */
import { readFileSync } from 'fs';
import { join } from 'path';

import { ESLint } from 'eslint';

/**
 * The lint rule of the Host door (`eslint.config.js`): outside `src/ssh/`, a call on a Host Server fails with the
 * name of the fix. The "before" code is what `origin/master` had at each Host Call that now goes through the door.
 */
const root = join(__dirname, '..', '..');
// Jest cannot let ESLint import the config file by itself, so the test requires it and hands it over.
const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: require(join(root, 'eslint.config.js')) });
const MESSAGE = 'Use door.read, door.write or door.change (src/ssh/host-call.ts): every Host Call goes through the Host door.';

async function doorErrors(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(root, filePath) });
  return result!.messages.filter((m) => m.ruleId === 'no-restricted-syntax' && m.message === MESSAGE).map((m) => `${m.line}: ${m.message}`);
}

const BEFORE: Record<string, { file: string; code: string }> = {
  'a request in onServer (read-browser-tabs.ts)': {
    file: 'src/browser/read-browser-tabs.ts',
    code: "export const read = (connections: any, host: any, window: string) =>\n  connections.onServer(host, (server: any) => server.request({ browser_tabs: { window } }));\n",
  },
  'a request on a held server (host-say.ts)': {
    file: 'src/composer/host-say.ts',
    code: "export const say = async (live: any, say: object, signal: AbortSignal) => live.request({ say });\n",
  },
  'a subscription (host-write-request.ts)': {
    file: 'src/topics/host-write-request.ts',
    code: "export const first = (server: any, payload: object) => server.subscribe(payload, (item: unknown) => item);\n",
  },
  'the HostServer type (older-entries.ts)': {
    file: 'src/chat/older-entries.ts',
    code: "import type { HostServer } from '@/ssh/host-server';\nexport type Reader = (server: HostServer) => void;\n",
  },
};

describe('the Host door lint rule', () => {
  it.each(Object.entries(BEFORE))('fails %s outside src/ssh', async (_name, { file, code }) => {
    expect(await doorErrors(file, code)).not.toEqual([]);
  });

  it('lets src/ssh and tests call a Host Server', async () => {
    const code = BEFORE['a request in onServer (read-browser-tabs.ts)']!.code;
    expect(await doorErrors('src/ssh/host-call.ts', code)).toEqual([]);
    expect(await doorErrors('src/topics/visit.test.ts', code)).toEqual([]);
  });

  it('does not flag a store, a scheduler or an unrelated subscription', async () => {
    const code = 'export const a = (store: any, scheduler: any) => { store.subscribe(() => {}); scheduler.request(1, true); };\n';
    expect(await doorErrors('src/hooks/use-thing.ts', code)).toEqual([]);
  });

  it.each([
    'src/browser/read-browser-tabs.ts',
    'src/topics/host-session-paths.ts',
    'src/topics/host-writes.ts',
    'src/topics/visit.ts',
    'src/topics/unread-on-visit.ts',
    'src/hooks/use-go-to-paths.ts',
    'src/hooks/use-conversation.ts',
    'src/chat/older-entries.ts',
    'src/chat/answer.ts',
  ])('passes %s, which goes through the door', async (file) => {
    expect(await doorErrors(file, readFileSync(join(root, file), 'utf8'))).toEqual([]);
  });
});
