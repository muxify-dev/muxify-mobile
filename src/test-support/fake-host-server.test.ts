import { fakeHostServer } from './fake-host-server';
import { CONTRACT, runContract, type ContractWorld, type Kept } from './host-server-contract';

jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => { throw new Error('the contract gives its own Host Server'); } }));

/**
 * The fake Host Server keeps the contract that `e2e/host-server-contract.test.ts`
 * runs on a real `muxify server`: each group of the script gets, from the fake
 * set up as the Jest tests set it up, frames of the same shape. A failure
 * names the step and the key where the fake lies.
 */

/** The Host of the script, as the fake makes it up. */
const WORLD: ContractWorld = {
  folder: '/work/projects/folder',
  another: '/work/projects/another',
  missing: '/work/missing',
  loose: '/work',
  session: '0',
  tag: 'work',
  tabsWindow: '@2',
  plainWindow: '@0',
  goneWindow: '@9999',
  restartHost: async () => {},
};

const kept: Kept = {};

it.each(CONTRACT)('keeps the contract of $name', async (group) => {
  const problems = await runContract(group, WORLD, kept, (step) => {
    const fake = fakeHostServer();
    step.fake?.(fake, WORLD, kept);
    return fake.server;
  });
  expect(problems).toEqual([]);
});
