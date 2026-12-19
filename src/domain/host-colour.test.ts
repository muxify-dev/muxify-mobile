import { colourForNewHost, HOST_COLOURS, marksShown, parseHostColour, withColours, type HostColour } from '@/domain/host-colour';

describe('colourForNewHost', () => {
  it('takes the first palette colour that no Host has', () => {
    expect(colourForNewHost([])).toBe('blue');
    expect(colourForNewHost(['blue', 'green'])).toBe('orange');
  });

  it('does not take a colour back that a removed Host had: only the colours that stay count', () => {
    expect(colourForNewHost(['orange', 'green'])).toBe('blue');
  });

  it('cycles when all eight colours are taken, to the first of the least used', () => {
    expect(colourForNewHost([...HOST_COLOURS])).toBe('blue');
    expect(colourForNewHost([...HOST_COLOURS, 'blue'])).toBe('orange');
  });
});

describe('withColours', () => {
  it('gives each Host with no colour the first colour that none of the others has, in order, and keeps a stored one', () => {
    const stored: (HostColour | undefined)[] = [undefined, 'blue', undefined, 'green'];
    expect(withColours(stored)).toEqual(['orange', 'blue', 'purple', 'green']);
  });

  it('gives the palette in order to Hosts with none', () => {
    expect(withColours([undefined, undefined, undefined])).toEqual(['blue', 'orange', 'green']);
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
