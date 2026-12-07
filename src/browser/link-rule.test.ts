import { isWebLink, linkOpen, webLinkRuns } from './link-rule';

describe('a link that a tap opens on the phone', () => {
  it('is any http or https URL, whatever the host', () => {
    for (const url of ['https://github.com/a', 'http://localhost:3000/', 'HTTP://192.168.1.4/x', 'http://[::1]:80/', ' https://a.dev/ '])
      expect(isWebLink(url)).toBe(true);
  });

  it('is not a file link, a bare path or another scheme', () => {
    for (const url of ['file:///tmp/a.txt', '/tmp/a.txt', 'mailto:a@b.dev', 'ssh://host/', 'httpx://a.dev/', ''])
      expect(isWebLink(url)).toBe(false);
  });
});

describe('where a tapped link goes', () => {
  it.each([
    ['https://github.com/a', 'terminal', { kind: 'phoneTab', url: 'https://github.com/a' }],
    ['http://localhost:5173', 'chat', { kind: 'phoneTab', url: 'http://localhost:5173' }],
    ['mailto:a@b.dev', 'chat', { kind: 'system', url: 'mailto:a@b.dev' }],
    ['file:///tmp/a.txt', 'chat', { kind: 'system', url: 'file:///tmp/a.txt' }],
    ['mailto:a@b.dev', 'terminal', { kind: 'tap' }],
    ['file:///tmp/a.txt', 'terminal', { kind: 'tap' }],
  ] as const)('%s from the %s view', (url, source, expected) => {
    expect(linkOpen(url, source)).toEqual(expected);
  });
});

describe('the bare URLs of a text', () => {
  it('marks a URL and cuts the end of the sentence off it', () => {
    expect(webLinkRuns('Local: http://localhost:5173/.')).toEqual([
      { text: 'Local: ', url: null },
      { text: 'http://localhost:5173/', url: 'http://localhost:5173/' },
      { text: '.', url: null },
    ]);
  });

  it('cuts a closing parenthesis off', () => {
    expect(webLinkRuns('(see https://a.dev/x)')).toEqual([
      { text: '(see ', url: null },
      { text: 'https://a.dev/x', url: 'https://a.dev/x' },
      { text: ')', url: null },
    ]);
  });

  it('marks two URLs', () => {
    const runs = webLinkRuns('http://a.dev and https://b.dev/c?d=1, ok');
    expect(runs.filter((run) => run.url !== null).map((run) => run.url)).toEqual(['http://a.dev', 'https://b.dev/c?d=1']);
  });

  it('marks nothing in a text with no URL', () => {
    expect(webLinkRuns('no link here, ftp://x')).toEqual([{ text: 'no link here, ftp://x', url: null }]);
    expect(webLinkRuns('')).toEqual([]);
  });

  it('keeps the text whole', () => {
    for (const text of ['a http://x.dev/y. b', 'http://x.dev', '  https://a.dev/b)) c https://d.dev!', 'plain'])
      expect(webLinkRuns(text).map((run) => run.text).join('')).toBe(text);
  });
});
