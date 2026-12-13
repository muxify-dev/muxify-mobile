import { matchKey } from './match-key';

describe('matchKey', () => {
  it('drops the fragment, lower-cases the scheme and host, and strips the trailing slash', () => {
    expect(matchKey('HTTPS://GitHub.com/muxify-dev/muxify-mobile/pull/160/#issuecomment-1')).toBe('https://github.com/muxify-dev/muxify-mobile/pull/160');
  });

  it('calls a bare origin with and without its slash one page', () => {
    expect(matchKey('http://localhost:5173/')).toBe(matchKey('http://localhost:5173'));
  });

  it('keeps the path case and the query string, so another query is another page', () => {
    expect(matchKey('https://x.dev/Files?tab=a')).not.toBe(matchKey('https://x.dev/Files?tab=b'));
    expect(matchKey('https://x.dev/Files')).not.toBe(matchKey('https://x.dev/files'));
  });

  it('keeps the case of a user name', () => {
    expect(matchKey('https://Bob@Host.dev/')).toBe('https://Bob@host.dev');
  });

  it('leaves a string that is not a URL with a scheme alone, but for its fragment and trailing slash', () => {
    expect(matchKey('about:blank')).toBe('about:blank');
  });
});
