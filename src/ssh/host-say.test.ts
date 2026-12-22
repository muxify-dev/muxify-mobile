import { protocolFrames } from '@/test-support/protocol-frames';

import { parseSaid } from './host-say';

const frames = protocolFrames('8-conversation');
/** The pinned `say` requests, each with the `end` the Host gave it. */
const says = frames.filter((frame) => frame.kind === 'request' && frame.request.say)
  .map((frame) => ({ request: frame.request, end: frames.find((end) => end.kind === 'end' && end.id === frame.id)!.end }));

describe("the Host's answer to a Say", () => {
  it('gives the index of the pinned answer', () => {
    expect(parseSaid(says[0]!.end.ok)).toBe(4);
  });

  it('gives no index for `{}`, when the Agent does not know it yet', () => {
    expect(parseSaid({})).toBeNull();
  });
});
