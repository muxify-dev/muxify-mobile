/** What two URLs of one page have in common: see matchKey. */
export type MatchKey = string & { readonly __brand: 'MatchKey' };

/**
 * The key by which the phone and the Mac call two URLs one page. The same rule
 * as desktop Muxify's `TabURL.matchKey`: no `#fragment`, the scheme and the
 * host in lower case, no trailing "/". A query string stays: `?tab=files` is
 * another page.
 */
export function matchKey(url: string): MatchKey {
  const absolute = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)(.*)$/i.exec(url);
  const key = absolute ? `${absolute[1].toLowerCase()}://${lowerHost(absolute[2])}${absolute[3]}` : url;
  return key.replace(/#.*$/, '').replace(/\/+$/, '') as MatchKey;
}

/** The authority with its host in lower case; a user name and a password keep their case. */
function lowerHost(authority: string): string {
  const at = authority.lastIndexOf('@');
  return authority.slice(0, at + 1) + authority.slice(at + 1).toLowerCase();
}
