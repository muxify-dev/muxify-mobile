import { cancelOnAbort } from '@/ssh/host-server-channel';
import type { HostServer } from '@/ssh/host-server';
import { number, object } from '@/topics/json-shape';

import type { ComposerDestination } from './types';

/** The `index` of the Host's answer to `say`: `{ index }`, or `{}` when the Agent does not know it yet. */
export function parseSaid(json: unknown): number | null {
  const said = object(json, 'answer');
  return said.index === undefined || said.index === null ? null : number(said.index, 'answer.index');
}

/**
 * A Connection's Say: the Host request `say { conversation, text }`, sent
 * through its Host Server, which hands the text to the Agent's Chat Adapter.
 * With no Host Server there is no Adapter to take it.
 */
export function hostSay(server: () => HostServer | null): ComposerDestination['say'] {
  return async (say, signal) => {
    const live = server();
    if (live === null) throw new Error('No Host Server runs on this Connection');
    return parseSaid(await cancelOnAbort(live.request({ say }), signal));
  };
}
