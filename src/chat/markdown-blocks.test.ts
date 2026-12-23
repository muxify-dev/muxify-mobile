import { markdownBlocks } from './markdown-blocks';

describe('the block model of an assistant text', () => {
  it('maps headings, paragraphs, quotes, rules and code', () => {
    expect(markdownBlocks('## Title\n\nSome text.\n\n> quoted\n\n---\n\n```sh\nls -la\n```\n\n    indented')).toEqual([
      { kind: 'heading', level: 2, spans: [{ text: 'Title' }] },
      { kind: 'paragraph', spans: [{ text: 'Some text.' }] },
      { kind: 'quote', blocks: [{ kind: 'paragraph', spans: [{ text: 'quoted' }] }] },
      { kind: 'rule' },
      { kind: 'code', text: 'ls -la', lang: 'sh' },
      { kind: 'code', text: 'indented' },
    ]);
  });

  it('gives nested inline styles all their marks, and joins runs of one style', () => {
    expect(markdownBlocks('a **bold _both_** ~~gone~~ `x` [**go**](https://x.dev)\\*')).toEqual([{
      kind: 'paragraph',
      spans: [
        { text: 'a ' },
        { text: 'bold ', marks: ['bold'] },
        { text: 'both', marks: ['bold', 'italic'] },
        { text: ' ' },
        { text: 'gone', marks: ['strike'] },
        { text: ' ' },
        { text: 'x', marks: ['code'] },
        { text: ' ' },
        { text: 'go', marks: ['bold'], link: 'https://x.dev' },
        { text: '*' },
      ],
    }]);
  });

  it('marks a link to a Host-only address as local, so its menu has Open in Safari off', () => {
    expect(markdownBlocks('[app](http://localhost:3000) and [docs](https://x.dev)')).toEqual([{
      kind: 'paragraph',
      spans: [
        { text: 'app', link: 'http://localhost:3000', local: true },
        { text: ' and ' },
        { text: 'docs', link: 'https://x.dev' },
      ],
    }]);
  });

  it('keeps a list item as its own blocks, and the number of the first item', () => {
    expect(markdownBlocks('3. three\n4. four\n   - inner')).toEqual([{
      kind: 'list', ordered: true, start: 3, items: [
        [{ kind: 'paragraph', spans: [{ text: 'three' }] }],
        [{ kind: 'paragraph', spans: [{ text: 'four' }] }, { kind: 'list', ordered: false, start: 1, items: [[{ kind: 'paragraph', spans: [{ text: 'inner' }] }]] }],
      ],
    }]);
  });

  it('maps a table with its alignment', () => {
    expect(markdownBlocks('| a | b |\n|:--|--:|\n| 1 | **2** |')).toEqual([{
      kind: 'table', align: ['left', 'right'],
      head: [[{ text: 'a' }], [{ text: 'b' }]],
      rows: [[[{ text: '1' }], [{ text: '2', marks: ['bold'] }]]],
    }]);
  });

  it('keeps a line break inside its paragraph', () => {
    expect(markdownBlocks('one  \ntwo')).toEqual([{ kind: 'paragraph', spans: [{ text: 'one\ntwo' }] }]);
  });
});
