/**
 * The Row Contract of the native Chat View engine (ADR 0072): what JS sends to the
 * `ChatList` view, and what the view sends back. `modules/chat-list/ios/ChatListContract.swift`
 * is the same contract in Swift, and the fixtures in `modules/chat-list/tests/fixtures`
 * pin the wire that both sides read.
 *
 * A row's content is what its cell draws, with every word already made: JS keeps
 * all the row rules (`chat-rows.ts`), and native only draws and measures.
 */

/** The wire version. JS and native ship in one build; native refuses a batch of another version. */
export const ROW_CONTRACT_VERSION = 1;

export type Mark = 'bold' | 'italic' | 'code' | 'strike';

/**
 * A run of text with one style. `link` makes the run a link: a tap sends the
 * `link` event, and a long press opens its link menu. `local` marks a link to a
 * Host-only address, whose menu has Open in Safari off.
 */
export interface Span {
  text: string;
  marks?: Mark[];
  link?: string;
  local?: true;
}

export type Align = 'left' | 'center' | 'right';

/** The Markdown block model (D1). JS maps `marked`'s tokens to it, so the wire does not depend on `marked`. */
export type Block =
  | { kind: 'paragraph'; spans: Span[] }
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; spans: Span[] }
  /** Each item is its own blocks. `start` is the number of the first item of an ordered list. */
  | { kind: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { kind: 'quote'; blocks: Block[] }
  /** A fenced or indented code block: the code without the fence, drawn with Copy. */
  | { kind: 'code'; text: string; lang?: string }
  /** `align` has one entry for each column; null is the default. */
  | { kind: 'table'; align: (Align | null)[]; head: Span[][]; rows: Span[][][] }
  | { kind: 'rule' };

/** "Show all · 12 KB" at the end of a text the Host cut. A tap sends `showAll` with the Entry's index. */
export interface ShowAll {
  entry: number;
  label: string;
}

/** One text of a row, as an open tool row's call or result. */
export interface Part {
  text: Span[];
  showAll?: ShowAll;
}

/** What one cell draws, for each of the 12 kinds of `ChatRow`. */
export type RowContent =
  | { kind: 'user'; text: Span[]; showAll?: ShowAll }
  | { kind: 'assistant'; blocks: Block[]; showAll?: ShowAll }
  /** `size` is null while the tool runs. `call` and `result` come only while the row is open. */
  | {
    kind: 'tool'; name: string; summary: string; size: string | null; open: boolean; nested: boolean;
    call?: Part; result?: Part;
  }
  /** A tap sends `openThread` with the row's key. `live` is what a running sub-agent does now. */
  | { kind: 'thread'; name: string; title: string; trail: string; live: string | null }
  | { kind: 'marker'; text: string }
  | { kind: 'turn'; text: string }
  | { kind: 'command'; text: Span[]; showAll?: ShowAll }
  /** `text` is already cut to its first lines while closed. `open` is null when the whole output fits. */
  | { kind: 'commandOutput'; text: Span[]; open: boolean | null; showAll?: ShowAll }
  /** `open` is null when the notice has no result to open. `body` comes only while it is open. */
  | { kind: 'notice'; mark: 'completed' | 'failed' | 'other'; summary: string; usage: string; open: boolean | null; body?: Part }
  | { kind: 'recap'; text: Span[]; showAll?: ShowAll }
  /** The members are rows of their own, after the group while it is open. */
  | { kind: 'toolGroup'; title: string; detail: string; open: boolean }
  | { kind: 'pending'; text: string; line: string };

export type RowKind = RowContent['kind'];

/** A row's place in the order. `rev` changes each time the row's content changes. */
export interface RowStamp {
  key: string;
  rev: number;
}

export type WireRow = RowStamp & RowContent;

/**
 * One update of the list. `order` is every row, oldest first. `rows` is the
 * content of the rows that native does not have: a new key, or a new `rev`.
 */
export interface RowBatch {
  v: typeof ROW_CONTRACT_VERSION;
  order: RowStamp[];
  rows: WireRow[];
}

/** Where the user reads: `points` from the top of the Anchor Row to the top of the view. */
export interface SavedPlace {
  anchor: string;
  points: number;
}

/** What the link menu of the Chat View asks JS to do with a link. */
export type LinkAction = 'copy' | 'share' | 'safari';
/** An item that the edit menu of a selection in a message adds: Copy Message, or Select Text (ADR 0101). */
export type EntryAction = 'copy' | 'select';

/**
 * What the native list sends back. Offsets are UIKit's `contentOffset.y`: points
 * from the top of the content. The scroll events feed the Scroll log (`scroll-watch.ts`).
 */
export type ChatListEvent =
  | { type: 'toggle'; key: string }
  | { type: 'openThread'; key: string }
  | { type: 'link'; url: string }
  /** An item of a link's menu, other than Open: Open sends `link`, as a tap does. */
  | { type: 'linkAction'; url: string; action: LinkAction }
  /** On a message row only: a user or Agent message, a command or its output, or a recap. */
  | { type: 'entryAction'; key: string; action: EntryAction }
  | { type: 'showAll'; entry: number }
  /** The oldest row came into view: JS asks the Host for the page before it. */
  | { type: 'topReached' }
  /** Native decided this at the change; JS uses it only for the "↓ N new" pill and the "seen" row. */
  | { type: 'atBottom'; atBottom: boolean }
  /** The place to keep for the chat, sent when a scroll ends and when the view goes. */
  | { type: 'place'; place: SavedPlace }
  /** Native lost its rows (a new view) or got an order with a stamp it does not hold: send every row again. */
  | { type: 'resync' }
  /** Native could not read a batch, so the list keeps its old rows. A bug of the build; `reason` has no text of the chat. */
  | { type: 'refused'; reason: string }
  | { type: 'scroll'; offset: number; content: number; viewport: number }
  | { type: 'dragBegin'; offset: number }
  | { type: 'dragEnd'; offset: number; velocity: number }
  | { type: 'momentumBegin'; offset: number }
  | { type: 'momentumEnd'; offset: number }
  | { type: 'content'; height: number }
  | { type: 'viewport'; height: number }
  | { type: 'rowHeight'; key: string; height: number }
  /** The keys of the rows in view, oldest first. */
  | { type: 'visible'; keys: string[] }
  /** The layout moved the offset by `by` points to keep the Anchor Row still: the native wording of keep-still. */
  | { type: 'anchorHeld'; anchor: string; by: number }
  /** A horizontal drag that native gave to the Pane Swipe (D5). JS keeps the thresholds. */
  | { type: 'swipe'; phase: 'began' | 'moved' | 'ended' | 'cancelled'; dx: number; velocity: number };
