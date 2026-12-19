import { firstReadAnswered } from '@/domain/host-screen';
import type { Listing } from '@/domain/host-listing';
import { timeAgo } from '@/lib/relative-time';
import type { ConnectStep } from '@/tmux/attach';
import { lastReceived, type Freshness, type HostTopics } from '@/topics/host-topics';

/**
 * The one line under a Host's name in its section of Home. `text` is empty
 * when the Listing is current; `tryAgain` says the line ends with Try again.
 */
export interface HostHeaderState {
  text: string;
  tryAgain: boolean;
  /** Present while a try runs: the line shows a spinner before its words. */
  busy?: true;
}

/** Where a try that the user started stands: a step of the dial, or the Connection held and the Listing on its way. */
export type TryStep = ConnectStep | 'reading';

/** What the line says of one step of a try, and the address the dial goes to. */
export function tryStepWords(step: TryStep, address: string): string {
  switch (step) {
    case 'connecting': return `Connecting to ${address}…`;
    case 'checking-host-key': return 'Checking the Host key…';
    case 'signing-in': return 'Signing in…';
    case 'attaching':
    case 'reading': return 'Reading Topics…';
  }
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
  /** The step of a try the user started, as the screen shows it, or null. */
  trying: TryStep | null;
  /** The Host's address as the Host record holds it, which the dial's first step names. */
  address: string;
  /** When the last try ended, or null: a failure after it says how long ago it was. */
  lastTry: number | null;
}

/** What the line says while a Host's first read runs. */
export const READING = 'Reading…';

const NONE: HostHeaderState = { text: '', tryAgain: false };

const notUpdated = (at: number, now: number): string => `Not updated · ${timeAgo(new Date(at), new Date(now))}`;

/**
 * What a section's header says of its Host, from the Host's reading. A
 * collapsed section holds no Connection, so it says only how old the last
 * known Listing is and offers no Try again: its tap opens it.
 */
export function hostHeaderState({ listing, topics, freshness, problem, held, now, trying, address, lastTry }: HostHeaderInput): HostHeaderState {
  if (!held) {
    const last = lastReceived(topics);
    const current = topics.kind === 'listed' && topics.doubt === null;
    return last === null || current ? NONE : { text: notUpdated(last.at, now), tryAgain: false };
  }
  if (trying !== null) return { text: tryStepWords(trying, address), tryAgain: false, busy: true };
  const afterTry = lastTry === null ? '' : ` · ${timeAgo(new Date(lastTry), new Date(now))}`;
  if (problem !== null) return { text: `${problem.title}${afterTry}`, tryAgain: true };
  if (topics.kind === 'failed' && topics.last === null) return { text: `${topics.error}${afterTry}`, tryAgain: true };
  if (freshness.kind === 'not-updated') return { text: notUpdated(freshness.at, now), tryAgain: true };
  if (topics.kind === 'installing' || topics.kind === 'updating') return { text: 'Installing Muxify…', tryAgain: false, busy: true };
  if (topics.kind === 'unavailable') return { text: 'Topics unavailable', tryAgain: false };
  if (!firstReadAnswered({ listing, topics })) return { text: READING, tryAgain: false };
  if (freshness.kind === 'updating') return { text: 'Updating…', tryAgain: false, busy: true };
  return NONE;
}
