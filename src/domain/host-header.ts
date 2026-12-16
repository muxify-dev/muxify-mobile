import { firstReadAnswered } from '@/domain/host-screen';
import type { Listing } from '@/domain/host-listing';
import { timeAgo } from '@/lib/relative-time';
import { lastReceived, type Freshness, type HostTopics } from '@/topics/host-topics';

/**
 * The one line under a Host's name in its section of Home. `text` is empty
 * when the Listing is current; `tryAgain` says the line ends with Try again.
 */
export interface HostHeaderState {
  text: string;
  tryAgain: boolean;
}

export interface HostHeaderInput {
  listing: Listing;
  topics: HostTopics;
  freshness: Freshness;
  /** The Host Problem's title in the words the user reads, or null. */
  problem: { title: string } | null;
  /** Whether the section holds the Host's Connection: false while it is collapsed. */
  held: boolean;
  now: number;
}

const NONE: HostHeaderState = { text: '', tryAgain: false };

const notUpdated = (at: number, now: number): string => `Not updated · ${timeAgo(new Date(at), new Date(now))}`;

/**
 * What a section's header says of its Host, from the Host's reading. A
 * collapsed section holds no Connection, so it says only how old the last
 * known Listing is and offers no Try again: its tap opens it.
 */
export function hostHeaderState({ listing, topics, freshness, problem, held, now }: HostHeaderInput): HostHeaderState {
  if (!held) {
    const last = lastReceived(topics);
    const current = topics.kind === 'listed' && topics.doubt === null;
    return last === null || current ? NONE : { text: notUpdated(last.at, now), tryAgain: false };
  }
  if (problem !== null) return { text: problem.title, tryAgain: true };
  if (topics.kind === 'failed' && topics.last === null) return { text: topics.error, tryAgain: true };
  if (freshness.kind === 'not-updated') return { text: notUpdated(freshness.at, now), tryAgain: true };
  if (topics.kind === 'installing' || topics.kind === 'updating') return { text: 'Installing Muxify…', tryAgain: false };
  if (topics.kind === 'unavailable') return { text: 'Topics unavailable', tryAgain: false };
  if (!firstReadAnswered({ listing, topics })) return { text: 'Reading…', tryAgain: false };
  if (freshness.kind === 'updating') return { text: 'Updating…', tryAgain: false };
  return NONE;
}
