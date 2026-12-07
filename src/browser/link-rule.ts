/**
 * The Link Rule: where a link that the user taps in a Pane goes, whichever
 * view of the Pane shows it, and the one finder of bare URLs in plain text.
 * See ADR 0061.
 */

/** The view of a Pane that the tap came from. */
export type LinkSource = 'terminal' | 'chat';

/**
 * Where a tapped link goes. `phoneTab`: the Web View, as a Phone Tab of the
 * Pane's Window. `system`: iOS opens it, as for a `mailto:` link. `tap`: the
 * link is not the phone's, and the tap stays the program's click.
 */
export type LinkOpen = { kind: 'phoneTab'; url: string } | { kind: 'system'; url: string } | { kind: 'tap' };

/**
 * Whether a link in a Pane is one the phone opens in the Web View: an http or
 * https URL. Any host, `localhost` and private addresses too: the reachability
 * filter in `tabs.ts` is for the Mac's Browser Tabs, which the phone lists only
 * when it can load them. A tapped link is tried, and the Web View says why a
 * page did not load.
 */
export function isWebLink(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

export function linkOpen(url: string, source: LinkSource): LinkOpen {
  if (isWebLink(url)) return { kind: 'phoneTab', url };
  return source === 'chat' ? { kind: 'system', url } : { kind: 'tap' };
}

/** The shape of a bare http or https URL in text. */
export const URL_SHAPE = /https?:\/\/[^\s<>"'`]+/g;
/** What ends a sentence, not a URL. */
export const SENTENCE_END = /[.,;:!?)\]}]+$/;

/**
 * Plain text cut into runs, with each bare http or https URL in a run of its
 * own, `url` set. The run texts joined are the input.
 */
export function webLinkRuns(text: string): Array<{ text: string; url: string | null }> {
  const runs: Array<{ text: string; url: string | null }> = [];
  let at = 0;
  for (const found of text.matchAll(URL_SHAPE)) {
    const url = found[0].replace(SENTENCE_END, '');
    const from = found.index ?? 0;
    if (from > at) runs.push({ text: text.slice(at, from), url: null });
    runs.push({ text: url, url });
    at = from + url.length;
  }
  if (at < text.length) runs.push({ text: text.slice(at), url: null });
  return runs;
}
