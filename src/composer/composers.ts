import { createComposer, type Composer } from './composer';
import type { ComposerDestination } from './types';

/**
 * The Composers of the app, one for each saved Host.
 *
 * An Attach ends when the user opens a Session on another Host, and the text
 * the user typed must not end with it. So the Composer is the Host's, and an
 * Attach only lends it the way to the Panes for as long as the Attach lives.
 */
export interface Composers {
  /** Gives the Host's Composer to an Attach. `leave` takes the way to the Panes back; the Drafts stay. */
  join(hostId: string, destination: (paneId: string) => ComposerDestination): { composer: Composer; leave(): void };
}

interface HostComposer {
  readonly composer: Composer;
  /** The way to the Panes of the Attach that is open, or null between two. */
  destination: ((paneId: string) => ComposerDestination) | null;
}

export function createComposers(): Composers {
  const hosts = new Map<string, HostComposer>();
  const make = (hostId: string): HostComposer => {
    const host: HostComposer = {
      composer: createComposer((paneId) => {
        if (!host.destination) throw new Error('The Connection changed. Draft kept.');
        return host.destination(paneId);
      }),
      destination: null,
    };
    hosts.set(hostId, host);
    return host;
  };
  return {
    join(hostId, destination) {
      const host = hosts.get(hostId) ?? make(hostId);
      host.destination = destination;
      return {
        composer: host.composer,
        leave() {
          if (host.destination !== destination) return;
          host.composer.detach();
          host.destination = null;
        },
      };
    },
  };
}
