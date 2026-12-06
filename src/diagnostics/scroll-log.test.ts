import { createLog } from './log';
import { createScrollLog } from './scroll-log';

describe('the scroll log', () => {
  it('records nothing until it is turned on, then records under the tag scroll', () => {
    const book = createLog();
    const scroll = createScrollLog(book);

    scroll.say('before');
    scroll.set(true);
    scroll.say('during');
    scroll.set(false);
    scroll.say('after');

    expect(book.entries().map((entry) => `${entry.tag} ${entry.text}`)).toEqual([
      'scroll scroll logging on',
      'scroll during',
      'scroll scroll logging off',
    ]);
  });

  it('says nothing for a switch that changes nothing', () => {
    const book = createLog();

    createScrollLog(book).set(false);

    expect(book.entries()).toEqual([]);
  });
});
