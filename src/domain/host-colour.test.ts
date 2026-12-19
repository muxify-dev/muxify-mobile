import { hostColours, HOST_COLOURS, marksShown, parseHostColour, type ColouredHost } from '@/domain/host-colour';

const hosts = (count: number): ColouredHost[] => Array.from({ length: count }, (_, at) => ({ id: `h${at}` }));
const read = (list: ColouredHost[]) => list.map((host) => hostColours(list).get(host.id));

describe('hostColours', () => {
  it('gives the Hosts the palette in order', () => {
    expect(read(hosts(3))).toEqual(['blue', 'orange', 'green']);
  });

  it('gives a new Host the first colour that no other Host has', () => {
    const list: ColouredHost[] = [{ id: 'a' }, { id: 'b', colour: 'blue' }, { id: 'c' }];
    expect(read(list)).toEqual(['orange', 'blue', 'green']);
  });

  it('frees the colour of a removed Host', () => {
    const list = hosts(3);
    expect(read(list.slice(1))).toEqual(['blue', 'orange']);
  });

  it('keeps a stored pick, even one that another Host also has', () => {
    const list: ColouredHost[] = [{ id: 'a', colour: 'red' }, { id: 'b', colour: 'red' }, { id: 'c' }];
    expect(read(list)).toEqual(['red', 'red', 'blue']);
  });

  it('cycles when all eight colours are taken', () => {
    const colours = read(hosts(11));
    expect(colours.slice(0, 8)).toEqual([...HOST_COLOURS]);
    expect(colours.slice(8)).toEqual(['blue', 'orange', 'green']);
  });
});

describe('parseHostColour', () => {
  it('reads a name of the palette and nothing else', () => {
    expect(parseHostColour('teal')).toBe('teal');
    expect(parseHostColour('mauve')).toBeUndefined();
    expect(parseHostColour(3)).toBeUndefined();
  });
});

describe('marksShown', () => {
  it('shows marks for two Hosts and not for one', () => {
    expect(marksShown(2)).toBe(true);
    expect(marksShown(1)).toBe(false);
    expect(marksShown(0)).toBe(false);
  });
});
