/**
 * Every Host Write of the phone, as the `EnvironmentCommand` of MuxifyCore
 * that the Host Server runs. A sheet's write is a Change (`ChangeAsk`) that a
 * Pending Action starts, and it goes into the Outbox with its Request id by
 * `sendEnvironment`. Nothing is read after a write: the Host Server pushes the
 * change. The JSON is pinned by MuxifyCore's `TopicWireTests`.
 */
import { hostDoor, type ReadEnd, type ServerConnections } from '@/ssh/host-call';
import type { Host } from '@/storage/records';
import { appConnections } from '@/tmux/ssh-connection';

import { parseAddedSession } from './add-session';
import { changeAsk, readAsk, refuse, tryChange, type ChangeAsk, type ReadAsk } from './ask';
import { cardRef, cardTarget, type BoardCard } from './board-card';
import { parseEnvironment, type BoardSessionId, type EnvironmentSnapshot, type SessionId, type TopicId } from './environment';
import { array, object } from './json-shape';
import { sendEnvironment, type EnvironmentAnswer, type EnvironmentCommand } from './host-write-request';
import type { RequestId } from './request';
import { parseMoved, type MoveDestination, type Moved } from './move-to-topic';
import { parseNewTopic } from './new-topic';
import { parseNewWindow } from './new-window';
import { placed } from './place-after';
import type { SortKey } from './sort-key';
import { isReadable, READ_SCOPES, type CardAction, type TopicAction } from './topic-action';
import { parseTopicDetail, TOPIC_GONE, type TopicDetail } from './topic-detail';
import type { Drop } from './topic-drop';
import type { TopicChange, TopicWrite } from './topic-edit';
import type { Wake } from './wake-topic';

/** `create`: an Empty Topic with this title. The Host gives it the Request's id. */
export function createCommand(title: string): EnvironmentCommand {
  return { create: { title } };
}

/** `rename` or `note` (no `text` for no Note). */
export function changeCommand(change: TopicChange): EnvironmentCommand {
  switch (change.field) {
    case 'title':
      return { rename: { title: change.title } };
    case 'note':
      return { note: change.note === null ? {} : { text: change.note } };
  }
}

/** The menu orders that close a Topic with the Sessions `topic_choices` offers. */
export type ClosingAction = Extract<TopicAction, 'settle' | 'settle-stopping-sessions' | 'forget' | 'forget-stopping-sessions'>;

const CLOSING: Record<ClosingAction, { close: 'settle' | 'forget'; stopSessions: boolean }> = {
  settle: { close: 'settle', stopSessions: false },
  'settle-stopping-sessions': { close: 'settle', stopSessions: true },
  forget: { close: 'forget', stopSessions: false },
  'forget-stopping-sessions': { close: 'forget', stopSessions: true },
};

/**
 * The command of a menu order on this kind of card that needs nothing from
 * the Host first. Mark as Read and Mark as Unread take the card's scope from
 * `READ_SCOPES`; no menu offers them on a card with nothing to read.
 */
export function actionCommand(action: CardAction, card: BoardCard['kind']): EnvironmentCommand {
  switch (action) {
    case 'mark-read':
    case 'mark-unread':
      if (!isReadable(card)) throw new Error(`A ${card} card has nothing to read.`);
      return { mark_read: { change: action === 'mark-read' ? 'read' : 'unread', scope: READ_SCOPES[card][action] } };
    case 'bench':
      return { bench_topic: {} };
    case 'unbench':
      return { unbench_topic: {} };
    case 'pin':
      return { pin: {} };
    case 'unpin':
      return { unpin: {} };
  }
}

/**
 * `settle` with the Sessions that `topic_choices` offered: each kept with no
 * Topic, or each stopped. No Worktree is removed, as the Host CLI's Settle
 * without `--remove-worktrees` does.
 */
export function settleCommand(choices: readonly object[], stopSessions: boolean): EnvironmentCommand {
  return { settle: { choices: disposed(choices, stopSessions) } };
}

/**
 * `forget` with the Sessions that `topic_choices` offered for it, kept or
 * stopped as in Settle. No Worktree is removed, as the Host CLI's Forget
 * without `--remove-worktrees` does.
 */
export function forgetCommand(choices: readonly object[], stopSessions: boolean): EnvironmentCommand {
  return { forget: { choices: disposed(choices, stopSessions), worktrees: [] } };
}

function disposed(choices: readonly object[], stopSessions: boolean): object[] {
  return choices.map((choice) => ({ ...choice, disposition: stopSessions ? 'kill' : 'keep', remove_worktree: false }));
}

/**
 * The command of Settle or Forget, with the Sessions the Host offers for it
 * now. A Host that does not answer the read of them gives its reason, and
 * nothing is sent.
 */
export async function closingCommand(
  host: Host,
  topic: TopicId,
  action: ClosingAction,
  connections: ServerConnections = appConnections(),
): Promise<EnvironmentCommand | { error: string }> {
  const { close, stopSessions } = CLOSING[action];
  const choices = await topicChoices(host, topic, close, connections);
  if (choices.kind !== 'answered') return { error: choices.reason };
  return close === 'settle' ? settleCommand(choices.answer, stopSessions) : forgetCommand(choices.answer, stopSessions);
}

/** `move_card` next to a card. */
export function dropCommand(drop: Drop): EnvironmentCommand {
  return { move_card: { move: { [drop.side]: { card: cardRef(drop.anchor) } } } };
}

/**
 * `put_card` at a sort key: the Host puts the card where the key falls among
 * its cards, above its Bench line or past it (ADR 0082). The target is the card.
 */
export function putCommand(key: SortKey): EnvironmentCommand {
  return { put_card: { key } };
}

export function wakeCommand(wake: Wake): EnvironmentCommand {
  return wake === 'reopen' ? { reopen: {} } : { start_fresh: {} };
}

/**
 * `move` of a Session into an open Topic, or into a new Topic with this
 * title. The Session keeps running, and the Host renames it for the Topic.
 */
export function moveCommand(to: MoveDestination): EnvironmentCommand {
  return { move: { to: to.kind === 'topic' ? { topic: { ref: { id: to.topic } } } : { new_topic: { title: to.title } } } };
}

/** A folder to add a Session at, as a row of the Host's Session Paths gives it, or as the user typed it. */
export interface SessionFolder {
  /** Absolute on the Host. */
  directory: string;
  /** The row's checkout: a Worktree, or a repository's own folder. Null for a plain folder, or one that was typed. */
  worktree: { path: string } | null;
  /** The row's Session name, which the Host starts the Session's name with. */
  name?: string;
}

/**
 * `add_session` at the folder, in the checkout of its row, or in a new
 * Worktree from that checkout. `chosenName` is the Session's exact name in
 * the Topic: a second run finds the Session that has it and makes no second
 * one. See `freeSessionName`.
 */
export function addSessionCommand(
  folder: SessionFolder,
  options: { newWorktree?: boolean; chosenName?: string } = {},
): EnvironmentCommand | { error: string } {
  const checkout = folder.worktree?.path;
  if (options.newWorktree && checkout === undefined) {
    return { error: `A new Worktree needs a git repository, and ${folder.directory} is not one.` };
  }
  const workingCopy = checkout === undefined
    ? { directory: {} }
    : options.newWorktree ? { new_worktree: { from: checkout } } : { worktree: { path: checkout } };
  return {
    add_session: {
      directory: folder.directory,
      working_copy: workingCopy,
      ...(folder.name === undefined ? {} : { name: folder.name }),
      ...(options.chosenName === undefined ? {} : { chosen_name: options.chosenName }),
    },
  };
}

/**
 * `new_window` at a folder, for a Topic target: the Host opens a Window in the
 * Topic's Session for the folder, and adds a Session when the Topic has none
 * there. It needs a Host that declared `topic-windows`.
 */
export function newWindowInCommand(directory: string): EnvironmentCommand {
  return { new_window: { directory } };
}

/** `new_session`: a Session in no Topic at the folder. A name that a Session has gets `+2`, and so on. */
export function newSessionCommand(directory: string, name: string): EnvironmentCommand {
  return { new_session: { directory, name } };
}

/** Makes an Empty Topic with this title. A refusal fails with the Host's reason. */
export const createTopic = (title: string): ChangeAsk<{ kind: 'created'; topic: TopicId }> => changeAsk({
  key: title,
  write: async () => ({ command: createCommand(title) }),
  parse: (value) => ({ kind: 'created' as const, topic: parseNewTopic(value) }),
});

/** Changes one field of a Topic. `save` names the Save tap: each Save is its own Request. A refusal fails with the Host's reason, and the Host changes nothing. */
export const changeTopic = (topic: TopicId, change: TopicChange, save = '') => tryChange({
  key: JSON.stringify([topic, change, save]),
  write: async () => ({ command: changeCommand(change), target: { topic } }),
  parse: () => undefined,
});

/** Sends one write for a card whose command is known. */
export async function writeCard(
  host: Host,
  card: BoardCard,
  command: EnvironmentCommand,
  request: RequestId,
  sending?: () => void,
): Promise<TopicWrite> {
  return changed(await sendEnvironment(host, { command: await placed(host, command), target: cardTarget(card), request }, sending));
}

/** How a wake of a Dormant Board Session ended: the name of the Session the Host made, or why there is none. */
export type BoardSessionWake = { kind: 'woke'; session: string } | Exclude<EnvironmentAnswer, { kind: 'answered' }>;

/**
 * Reopens or Starts Fresh a Dormant Board Session. The Host answers with the
 * name of its Session, which the phone attaches to: there is no Topic to read.
 */
export async function wakeBoardSession(
  host: Host,
  id: BoardSessionId,
  wake: Wake,
  request: RequestId,
  sending?: () => void,
): Promise<BoardSessionWake> {
  const answer = await sendEnvironment(host, { command: wakeCommand(wake), target: { board_session: id }, request }, sending);
  return answered(answer, (value) => ({ kind: 'woke', session: parseAddedSession(value) }));
}

/** Moves a Session into a Topic. A refusal fails with the Host's reason, and the Host moves nothing. */
export const moveSession = (session: SessionId, to: MoveDestination): ChangeAsk<Moved> => changeAsk({
  key: JSON.stringify(to),
  write: async () => ({ command: moveCommand(to), target: { session } }),
  parse: parseMoved,
});

/**
 * The Sessions that Settle or Forget offers for the Topic, as the Host reads
 * them now: `topic_choices`. It changes nothing.
 */
export function topicChoices(
  host: Host,
  topic: TopicId,
  action: 'settle' | 'forget',
  connections: ServerConnections = appConnections(),
): Promise<ReadEnd<object[]>> {
  return hostDoor(connections).read(
    host,
    { topic_choices: { action, target: { topic: { id: topic } } } },
    (answer) => array(object(answer, 'topic choices').sessions, 'sessions').map((session, index) => object(session, `sessions[${index}]`)),
  );
}

/**
 * Adds a Session to a Topic at the folder. A folder that starts with `~` is
 * the Host's home: the Host Server takes only absolute folders. A folder that
 * is not there, or any other refusal, fails with the Host's reason, and the
 * Host makes nothing. `key` names what is sent, so a second start of it is the
 * same Request.
 */
export const addSession = (
  topic: TopicId,
  folder: SessionFolder,
  options: { newWorktree?: boolean; chosenName?: string },
  key: string,
): ChangeAsk<{ kind: 'added'; session: string }> => changeAsk({
  key,
  write: async (host) => {
    const command = addSessionCommand({ ...folder, directory: await onHost(host, folder.directory) }, options);
    return 'error' in command ? refuse(String(command.error)) : { command, target: { topic } };
  },
  parse: (value) => ({ kind: 'added' as const, session: parseAddedSession(value) }),
});

/**
 * Opens a Window in a folder of a Topic, and answers with the Session and the
 * Window the Host made, which the phone goes to. A folder that starts with `~` is the
 * Host's home. The Request is the same on a second send, so the Host opens one
 * Window. A refusal, such as a folder that is not there, fails with the
 * Host's reason, and the Host opens nothing.
 */
export const newWindowIn = (topic: TopicId, directory: string) => changeAsk({
  key: directory,
  write: async (host) => ({ command: newWindowInCommand(await onHost(host, directory)), target: { topic } }),
  parse: (value) => ({ kind: 'opened' as const, ...parseNewWindow(value) }),
});

/** Makes a Session in no Topic at a folder on the Host, as a Go to pick does. */
export const newSession = (directory: string, name: string, unlessGone?: () => string | undefined): ChangeAsk<{ kind: 'added'; session: string }> => changeAsk({
  key: JSON.stringify([directory, name]),
  unlessGone,
  write: async (host) => ({ command: newSessionCommand(await onHost(host, directory), name) }),
  parse: (value) => ({ kind: 'added' as const, session: parseAddedSession(value) }),
});

/**
 * The folder with a leading `~` made the Host's home, which one exec of the
 * Host's shell gives. Any other folder is as it was given.
 */
export async function onHost(host: Host, folder: string): Promise<string> {
  if (folder !== '~' && !folder.startsWith('~/')) return folder;
  const home = await appConnections().read(host, async (transport) => (await transport.exec('printf %s "$HOME"')).stdout.trim());
  if (!home.startsWith('/')) throw new Error(`Could not find the home folder of ${host.displayName}.`);
  return folder === '~' ? home : `${home.replace(/\/+$/, '')}/${folder.slice(2)}`;
}

function changed(answer: EnvironmentAnswer): TopicWrite {
  return answer.kind === 'answered' ? { kind: 'changed' } : answer;
}

/** The parsed answer, or why it could not be read. The Host made the change either way. */
function answered<T>(answer: EnvironmentAnswer, parse: (value: unknown) => T): T | Exclude<EnvironmentAnswer, { kind: 'answered' }> {
  if (answer.kind !== 'answered') return answer;
  try {
    return parse(answer.answer);
  } catch (error) {
    return { kind: 'failed', error: `Could not read the answer of the Host: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** The Host's Listing as its Host Server pushes it now. It is how a sheet checks a write it is unsure of. */
export function pushedListing(host: Host, signal?: AbortSignal): Promise<ReadEnd<EnvironmentSnapshot>> {
  return hostDoor(appConnections()).firstPush(host, { snapshot: {} }, parseEnvironment, signal);
}

/** One Topic as its Host Server pushes it now. A Topic that is gone fails with the reason. */
export function pushedTopic(host: Host, topic: TopicId, signal?: AbortSignal): Promise<ReadEnd<TopicDetail>> {
  return hostDoor(appConnections()).firstPush(host, { topic: { id: topic } }, (item) => {
    if (item === null) throw new Error(TOPIC_GONE);
    return parseTopicDetail(item);
  }, signal);
}

/** The Listing as a Host Read of a Pending Action. */
export const listingRead: ReadAsk<EnvironmentSnapshot> = readAsk(pushedListing);

/** One Topic as a Host Read of a Pending Action. */
export const topicRead = (topic: TopicId): ReadAsk<TopicDetail> => readAsk((host, signal) => pushedTopic(host, topic, signal));

/** Check uses the same absolute folder as the new_window command, including for the home row. */
export const windowFolderRead = (folder: string): ReadAsk<string> =>
  readAsk(async (host) => ({ kind: 'answered', answer: await onHost(host, folder) }));
