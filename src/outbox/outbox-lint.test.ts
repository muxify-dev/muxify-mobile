/** @jest-environment node */
import { readFileSync } from 'fs';
import { join } from 'path';

import { ESLint } from 'eslint';

/**
 * The lint rule of the Outbox (`eslint.config.js`): outside `src/outbox/`, a call of `door.write` fails with the
 * name of the fix. The "before" code is what `origin/master` had at each Host Write that now goes into the Outbox.
 */
const root = join(__dirname, '..', '..');
// Jest cannot let ESLint import the config file by itself, so the test requires it and hands it over.
const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: require(join(root, 'eslint.config.js')) });
const FIX = 'Put a Change into the Outbox';

async function writeErrors(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(root, filePath) });
  return result!.messages.filter((m) => m.ruleId === 'no-restricted-syntax' && m.message.startsWith(FIX)).map((m) => `${m.line}: ${m.message}`);
}

const BEFORE: Record<string, { file: string; code: string }> = {
  'hostDoor(connections).write (host-write-request.ts)': {
    file: 'src/topics/host-write-request.ts',
    code: 'export const send = async (hostDoor: any, connections: any, host: any, payload: object, sending: () => void) =>\n  hostDoor(connections).write(host, payload, sending);\n',
  },
  'hostDoor(connections).write (answer.ts)': {
    file: 'src/chat/answer.ts',
    code: "export const deliver = async (hostDoor: any, connections: any, run: any, request: object) =>\n  await hostDoor(connections).write(run.host, request, () => run.step('sending'));\n",
  },
  'door.write on a door in hand': {
    file: 'src/hooks/use-thing.ts',
    code: 'export const send = (door: any, host: any, payload: object) => door.write(host, payload);\n',
  },
  'door.say on a door in hand': {
    file: 'src/composer/send-say.ts',
    code: 'export const send = (door: any, host: any, say: object) => door.say(host, say);\n',
  },
  'door.write inside src/ssh/': {
    file: 'src/ssh/host-thing.ts',
    code: 'export const send = (door: any, host: any, payload: object) => door.write(host, payload);\n',
  },
};

describe('the Outbox lint rule', () => {
  it.each(Object.entries(BEFORE))('fails %s outside src/outbox', async (_name, { file, code }) => {
    expect(await writeErrors(file, code)).not.toEqual([]);
  });

  it('names the fix', async () => {
    const [message] = await writeErrors('src/hooks/use-thing.ts', BEFORE['door.write on a door in hand']!.code);
    expect(message).toContain('outboxOf(host).send');
  });

  it('lets src/outbox and tests call door.write', async () => {
    const code = BEFORE['door.write on a door in hand']!.code;
    expect(await writeErrors('src/outbox/outbox.ts', code)).toEqual([]);
    expect(await writeErrors('src/ssh/host-call.test.ts', code)).toEqual([]);
  });

  it('does not flag a file, a channel or another write', async () => {
    const code = 'export const a = (file: any, channel: any, store: any) => { file.write(1); channel.write(2); store.write(3); };\n';
    expect(await writeErrors('src/hooks/use-thing.ts', code)).toEqual([]);
  });

  it.each(['src/topics/host-write-request.ts', 'src/chat/answer.ts', 'src/ssh/host-call.ts'])(
    'passes %s, which goes through the Outbox',
    async (file) => {
      expect(await writeErrors(file, readFileSync(join(root, file), 'utf8'))).toEqual([]);
    },
  );
});
