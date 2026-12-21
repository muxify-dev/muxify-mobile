import { HostServerError } from '@/ssh/host-server-channel';
import { fakeHostServer } from '@/test-support/fake-host-server';
import { protocolFrames } from '@/test-support/protocol-frames';

import { hostSay } from './host-say';

const frames = protocolFrames('8-conversation');
/** The pinned `say` requests, each with the `end` the Host gave it. */
const says = frames.filter((frame) => frame.kind === 'request' && frame.request.say)
  .map((frame) => ({ request: frame.request, end: frames.find((end) => end.kind === 'end' && end.id === frame.id)!.end }));

describe("a Say through the Connection's Host Server", () => {
  it('sends the pinned request, and gives the index of the pinned answer', async () => {
    const fake = fakeHostServer();
    fake.on.say = () => says[0]!.end.ok;
    const index = await hostSay(() => fake.server)(says[0]!.request.say, new AbortController().signal);
    expect(fake.requests).toEqual([says[0]!.request]);
    expect(index).toBe(4);
  });

  it('gives no index for `{}`, when the Agent does not know it yet', async () => {
    const fake = fakeHostServer();
    fake.on.say = () => ({});
    expect(await hostSay(() => fake.server)({ conversation: 'm-1', text: 'go on' }, new AbortController().signal)).toBeNull();
  });

  it("fails with the Host's message when the Adapter cannot run, and with none when no Host Server runs", async () => {
    const fake = fakeHostServer();
    const { code, message } = says[1]!.end.error;
    fake.on.say = () => { throw new HostServerError(code, message); };
    await expect(hostSay(() => fake.server)(says[1]!.request.say, new AbortController().signal))
      .rejects.toMatchObject({ code: 'unavailable', message: 'The Adapter exited with status 1: boom' });
    await expect(hostSay(() => null)({ conversation: 'm-1', text: 'x' }, new AbortController().signal))
      .rejects.toThrow('No Host Server runs on this Connection');
  });
});
