import type { ComposerDestination } from '@/composer/types';
import { number, object } from '@/topics/json-shape';

import { callsOn } from './host-call';
import type { HostServer } from './host-server';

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
    return parseSaid(await callsOn(live).change({ say }, signal));
  };
}
