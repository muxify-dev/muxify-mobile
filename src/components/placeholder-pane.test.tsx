import { render, screen } from '@testing-library/react-native';

import { PlaceholderPane } from './placeholder-pane';

jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));

describe('the Placeholder of a Pane or Window that tmux has not made', () => {
  it('says "New Pane" for a split, and shows the keys typed meanwhile', async () => {
    await render(<PlaceholderPane placeholder={{ kind: 'pane', session: 'work', direction: 'right' }} typed="ls⏎" foreground="#fff" dim="#888" />);
    expect(screen.getByText('New Pane')).toBeTruthy();
    expect(screen.getByText('ls⏎')).toBeTruthy();
  });

  it('says "New Window" for a Window, with no keys line when none were typed', async () => {
    await render(<PlaceholderPane placeholder={{ kind: 'window', session: 'work' }} typed="" foreground="#fff" dim="#888" />);
    expect(screen.getByText('New Window')).toBeTruthy();
    expect(screen.queryByTestId('placeholder-typed')).toBeNull();
  });
});
