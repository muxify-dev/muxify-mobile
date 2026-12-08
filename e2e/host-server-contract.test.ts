// e2e: seam:host-server-contract
// e2e proves: `src/ssh/host-server.ts` `src/ssh/host-server-channel.ts` `src/test-support/host-server-contract.ts` `src/test-support/fake-host-server.ts` `src/test-support/protocol-frames.ts` `src/ssh/__fixtures__/host-server/*` `e2e/lib/host-server-sandbox.ts`
/**
 * The contract of the fake Host Server, against a real `muxify server`.
 *
 * Not part of `pnpm test`, which is hermetic:
 *
 *   pnpm e2e:host-server-contract
 *
 * It runs the script of `src/test-support/host-server-contract.ts` on a real
 * server, through the phone's own link, as
 * `src/test-support/fake-host-server.test.ts` runs it on the fake. When this
 * fails, the real server changed: change the contract, and then the fake, so
 * that the Jest tests stay true. The Host CLI and the sandbox are those of
 * e2e/lib/host-server-sandbox.ts.
 */
import { mkdirSync } from 'fs';
import { join } from 'path';

import type { HostServer } from '@/ssh/host-server';
import { CONTRACT, runContract, type ContractWorld, type Kept } from '@/test-support/host-server-contract';
import { shellQuote } from '@/tmux/commands';

import { hostServerSandbox, MUXIFY, until } from './lib/host-server-sandbox';

jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('@/storage/device-store', () => ({}));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => { throw new Error('the contract gives its own Host Server'); } }));

const sandbox = hostServerSandbox('contract');
const { root, projects, runInShell } = sandbox;
let server: HostServer;
let world: ContractWorld;
const kept: Kept = {};

beforeAll(async () => {
  await sandbox.start();
  mkdirSync(join(projects, 'folder'));
  mkdirSync(join(projects, 'another'));
  await runInShell(`${shellQuote(MUXIFY)} session-paths refresh`);
  // As desktop Muxify stores a Browser's Tabs: the URLs in the Window's options, with the active Tab's index.
  const tabsWindow = (await runInShell("tmux new-window -d -P -F '#{window_id}' -t 0:")).stdout.trim();
  await runInShell(`tmux set-option -wq -t ${shellQuote(tabsWindow)} @muxify_tabs 'http://100.101.102.103:8080/ https://github.com/' \\; ` +
    `set-option -wq -t ${shellQuote(tabsWindow)} @muxify_active_tab 1`);
  world = {
    folder: join(projects, 'folder'),
    another: join(projects, 'another'),
    missing: join(root, 'missing'),
    loose: root,
    session: '0',
    tag: 'work',
    tabsWindow,
    plainWindow: (await runInShell("tmux display -p -t 0:0 '#{window_id}'")).stdout.trim(),
    goneWindow: '@9999',
    restartHost: async () => {
      server.close();
      await runInShell('tmux kill-server');
      await runInShell("tmux -f /dev/null new-session -d -s 0 -c '/'");
      server = sandbox.startServer();
      await until(server, ['live', 'sessions-only']);
    },
  };
  server = sandbox.startServer();
  await until(server, ['live', 'sessions-only']);
}, 30_000);

afterAll(async () => {
  server?.close();
  await sandbox.stop();
});

it.each(CONTRACT)('a real muxify server keeps the contract of $name', async (group) => {
  expect(await runContract(group, world, kept, () => server)).toEqual([]);
}, 60_000);
