import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { usePaneLoading } from './pane-loading';
import { PlaceholderPane } from './placeholder-pane';

jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));

const status = { target: 'a', order: 1, progress: 'sending' as const, close: jest.fn(), retrying: false, slidesOver: null, slid: jest.fn() };

function Loading({ kind, typed = '', progress, reason }: {
  kind: 'pane' | 'window'; typed?: string; progress: 'waiting' | 'sending' | 'unknown' | 'failed'; reason?: string;
}) {
  const animation = usePaneLoading(true);
  const placeholder = kind === 'pane' ? { kind, session: 'work', direction: 'right' as const } : { kind, session: 'work' };
  return <PlaceholderPane placeholder={placeholder} typed={typed} foreground="#fff" dim="#888" accent="#0af" animation={animation}
    status={{ ...status, placeholder, progress, reason }} />;
}

describe('the Placeholder of a Pane or Window that tmux has not made', () => {
  it.each([['pane', 'Splitting…'], ['window', 'Opening…']] as const)('shows the loading animation and no words for a %s that tmux makes now', async (kind, label) => {
    await render(<Loading kind={kind} progress="sending" />);
    const picture = screen.getByLabelText(label);
    await fireEvent(picture, 'layout', { nativeEvent: { layout: { width: 200, height: 300 } } });
    await act(async () => {});
    expect(screen.getByText(/./)).toHaveStyle({ color: '#0af' });
    expect(screen.queryByText(/New Pane|New Window/)).toBeNull();
    expect(screen.queryByTestId('placeholder-typed')).toBeNull();
  });

  it('shows the keys typed meanwhile', async () => {
    await render(<Loading kind="pane" typed="ls⏎" progress="sending" />);
    expect(screen.getByText('ls⏎')).toBeTruthy();
  });

  it('says why it waits under the animation', async () => {
    await render(<Loading kind="pane" progress="waiting" />);
    expect(screen.getByText('New Pane waits')).toBeTruthy();
    expect(screen.getByLabelText('Splitting…')).toBeTruthy();
  });

  it('shows the reason in place of the animation when the split failed', async () => {
    await render(<Loading kind="pane" progress="failed" reason="No space for a new Pane" />);
    expect(screen.getByText('No space for a new Pane')).toBeTruthy();
    expect(screen.queryByLabelText('Splitting…')).toBeNull();
  });
});
