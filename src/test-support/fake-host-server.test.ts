import { fakeHostServer } from './fake-host-server';
import { HELLO, runContract, type ContractWorld, type Kept } from './host-server-contract';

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
};

const fake = fakeHostServer();
const kept: Kept = {};

it.each([HELLO])('keeps the contract of $name', async (group) => {
  expect(await runContract(fake.server, group, WORLD, kept, (step) => step.fake?.(fake, WORLD, kept))).toEqual([]);
});
