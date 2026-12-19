import { orderWait, type WaitRow } from './order-wait';

/** "a@h" is a card `a` of Host `h`; "T" is a title, "line" the line's slot; a "/t" suffix makes a row tall. */
const row = (text: string): WaitRow => {
  const [body = '', height = 's'] = text.split('/');
  if (body === 'line') return { id: 'line', height, host: null, line: true };
  const [id = '', host = null] = body.split('@');
  return { id, height, host: host || null, line: false };
};
const rows = (text: string) => text.split(' ').filter(Boolean).map(row);
const verdict = (shown: string, newest: string, onScreen: string) => orderWait(rows(shown), rows(newest), new Set(onScreen.split(' ').filter(Boolean)));

describe('orderWait', () => {
  it('applies a change that is not an order change of any card', () => {
    expect(verdict('T a@h b@h', 'T a@h b@h', 'a b')).toEqual({ kind: 'apply' });
    expect(verdict('T a@h', 'T/t a@h', 'a')).toEqual({ kind: 'apply' });
  });

  it('applies when no row is known to be on screen', () => {
    expect(verdict('a@h b@h', 'b@h a@h', '')).toEqual({ kind: 'apply' });
  });

  it('waits when two cards on screen swap, and counts the one that moved', () => {
    expect(verdict('a@h b@h c@h', 'c@h a@h b@h', 'a b c')).toEqual({ kind: 'wait', hosts: ['h'], count: 1 });
  });

  it('waits when a card on screen is dropped, or one is added among them', () => {
    expect(verdict('a@h b@h c@h', 'a@h c@h', 'a b c')).toEqual({ kind: 'wait', hosts: ['h'], count: 1 });
    expect(verdict('a@h b@h', 'a@h x@g b@h', 'a b')).toEqual({ kind: 'wait', hosts: ['g'], count: 1 });
  });

  it('applies a reorder below the rows on screen', () => {
    expect(verdict('a@h b@h c@h d@h', 'a@h b@h d@h c@h', 'a b')).toEqual({ kind: 'apply' });
  });

  it('applies cards that are added after the last row on screen', () => {
    expect(verdict('a@h b@h', 'a@h b@h c@h', 'a b')).toEqual({ kind: 'apply' });
  });

  it('applies a reorder above the rows on screen when the rows keep their place', () => {
    expect(verdict('a@h b@h c@h d@h', 'b@h a@h c@h d@h', 'c d')).toEqual({ kind: 'apply' });
  });

  it('waits when a card above the rows on screen is added or dropped: they would shift', () => {
    expect(verdict('a@h c@h d@h', 'a@h x@h c@h d@h', 'c d')).toEqual({ kind: 'wait', hosts: ['h'], count: 1 });
    expect(verdict('a@h b@h c@h', 'b@h c@h', 'b c')).toEqual({ kind: 'wait', hosts: ['h'], count: 1 });
  });

  it('waits when a card above changes the height that the rows on screen sit under', () => {
    expect(verdict('a@h b@h c@h', 'b@h a@h/t c@h', 'c')).toEqual({ kind: 'wait', hosts: ['h'], count: 1 });
  });

  it('names each Host once, with the cards of all of them', () => {
    expect(verdict('a@h b@g c@h d@g', 'd@g c@h b@g a@h', 'a b c d')).toEqual({ kind: 'wait', hosts: ['h', 'g'], count: 3 });
  });

  it('applies a change of the rows that no Host orders, such as titles', () => {
    expect(verdict('T a@h b@h', 'T2 a@h b@h', 'T a b')).toEqual({ kind: 'apply' });
  });

  it('waits when the height of a card above the rows on screen changes, and counts that card', () => {
    expect(verdict('a@h b@h c@h', 'a@h/t b@h c@h', 'c')).toEqual({ kind: 'wait', hosts: ['h'], count: 1 });
  });

  it('waits when the height of a card among the rows on screen changes', () => {
    expect(verdict('a@h b@h c@h', 'a@h b@h/t c@h', 'b c')).toEqual({ kind: 'wait', hosts: ['h'], count: 1 });
  });

  it('applies a change of height of a card below the rows on screen', () => {
    expect(verdict('a@h b@h c@h', 'a@h b@h c@h/t', 'a b')).toEqual({ kind: 'apply' });
  });

  it('leaves the line slot out: it comes or goes with no verdict of its own', () => {
    expect(verdict('a@h b@h', 'line b@h a@h', 'a b')).toEqual({ kind: 'wait', hosts: ['h'], count: 1 });
    expect(verdict('line a@h b@h', 'a@h b@h', 'a b')).toEqual({ kind: 'apply' });
    expect(verdict('a@h b@h', 'line a@h b@h', 'a b')).toEqual({ kind: 'apply' });
  });

  it('judges the rows after the line the same with it there', () => {
    expect(verdict('line a@h b@h', 'line b@h a@h', 'a b')).toEqual({ kind: 'wait', hosts: ['h'], count: 1 });
  });

  describe('a card that passes a row no Host orders (the Bench row)', () => {
    it('waits when a Host moves its Bench line past a benched card: the card is the change', () => {
      expect(verdict('a1@a b1@b b2@b a2@a bench bX@b aX@a', 'a1@a b1@b b2@b a2@a bX@b bench aX@a', 'a1 b1 b2 a2 bench bX aX'))
        .toEqual({ kind: 'wait', hosts: ['b'], count: 1 });
    });

    it('waits the same when the card passes the Bench row the other way', () => {
      expect(verdict('a1@a b1@b b2@b a2@a bX@b bench aX@a', 'a1@a b1@b b2@b a2@a bench bX@b aX@a', 'a1 b1 b2 a2 bX bench aX'))
        .toEqual({ kind: 'wait', hosts: ['b'], count: 1 });
    });

    it('waits the same with the line of the strip over the rows', () => {
      expect(verdict('line a1@a b1@b bench bX@b aX@a', 'line a1@a b1@b bX@b bench aX@a', 'a1 b1 bench bX aX'))
        .toEqual({ kind: 'wait', hosts: ['b'], count: 1 });
    });

    it('applies when the card that passes the Bench row is below the rows on screen', () => {
      expect(verdict('a1@a b1@b bench bX@b aX@a', 'a1@a b1@b bX@b bench aX@a', 'a1 b1')).toEqual({ kind: 'apply' });
    });

    it('applies when no card passes the Bench row', () => {
      expect(verdict('a1@a bench bX@b aX@a', 'a1@a bench aX@a bX@b', 'a1')).toEqual({ kind: 'apply' });
    });
  });
});
