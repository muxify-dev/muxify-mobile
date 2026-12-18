import { Button, Text } from '@expo/ui/swift-ui';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AppPalettes } from '@/constants/app-theme';
import type { BoardSessionId, SessionId } from '@/topics/environment';
import type { HostGoToRow } from '@/topics/go-to-answer';

import { HostGoToList } from './host-go-to-list';

const text = (words: string) => ({ text: words, marks: [] });
const row = (id: string, target: HostGoToRow['target']): HostGoToRow =>
  ({ id, kind: 'row', title: text(id), detail: text(''), trailing: '', mark: null, target });
const DORMANT = row('notes', { board_session: { id: 'bs1' as BoardSessionId } });
const LIVE = row('docs', { session: { id: '$1' as SessionId, name: 'docs' } } as HostGoToRow['target']);

let renderer: ReactTestRenderer;
afterEach(async () => { await act(async () => renderer?.unmount()); });

const mount = async (onPick: jest.Mock, onWake: jest.Mock) => {
  await act(async () => {
    renderer = create(<HostGoToList sections={[{ id: 's', title: null, rows: [DORMANT, LIVE] }]} highlighted={-1}
      palette={AppPalettes.light} locked={false} onPick={onPick} onWake={onWake} />);
  });
};
const buttons = () => renderer.root.findAllByType(Button);
/** The menu items: the Buttons with words of their own. A row's Button has its words in its content. */
const items = () => buttons().flatMap((node) => (typeof node.props.label === 'string' ? [node.props.label as string] : []));
const labelled = (label: string) => buttons().find((node) =>
  node.props.modifiers?.some((modifier: { $type: string; label?: string }) => modifier.$type === 'accessibilityLabel' && modifier.label === label))!;

it('offers Reopen and Start Fresh in the menu of a Dormant Board Session, and on no other row', async () => {
  const onPick = jest.fn();
  const onWake = jest.fn();
  await mount(onPick, onWake);
  expect(items()).toEqual(['Reopen', 'Start Fresh']);

  const startFresh = buttons().find((node) => node.props.label === 'Start Fresh')!;
  await act(async () => startFresh.props.onPress());
  expect(onWake).toHaveBeenCalledWith(DORMANT, 'start-fresh');
  expect(onPick).not.toHaveBeenCalled();
});

it('Reopens on a tap, as before', async () => {
  const onPick = jest.fn();
  await mount(onPick, jest.fn());
  await act(async () => labelled('Reopen notes').props.onPress());
  expect(onPick).toHaveBeenCalledWith(DORMANT);
});

it('draws only the runs of a title that gets its marks while on show, not the old title in front of them', async () => {
  const plain = row('chezmoi', { session: { id: '$2' as SessionId, name: 'chezmoi' } } as HostGoToRow['target']);
  const list = (shown: HostGoToRow) => <HostGoToList sections={[{ id: 's', title: null, rows: [shown] }]} highlighted={-1}
    palette={AppPalettes.light} locked={false} onPick={jest.fn()} onWake={jest.fn()} />;
  await act(async () => { renderer = create(list(plain)); });
  await act(async () => renderer.update(list({ ...plain, title: { text: 'chezmoi', marks: [0, 1, 2, 3] } })));

  // The native Text draws its `text` and then its children, and keeps a `text` that stops coming.
  const withRuns = renderer.root.findAll((node) => node.type !== Text && Array.isArray(node.props.children)
    && node.props.children.length > 0 && node.props.children.every((child: { type?: unknown }) => child?.type === Text));
  expect(withRuns.length).toBeGreaterThan(0);
  for (const node of withRuns) expect(node.props.text).toBe('');
});

it('draws a match in bold at the size of its line, in the detail line as in the title', async () => {
  const marked = { ...row('main', { session: { id: '$3' as SessionId, name: 'main' } } as HostGoToRow['target']),
    title: { text: 'main', marks: [0] }, detail: { text: '1 window · ~/.local/share/chezmoi', marks: [26, 27, 28, 29] } };
  await act(async () => {
    renderer = create(<HostGoToList sections={[{ id: 's', title: null, rows: [marked] }]} highlighted={-1}
      palette={AppPalettes.light} locked={false} onPick={jest.fn()} onWake={jest.fn()} />);
  });
  type Modifier = { $type: string; size?: number };
  const runs = renderer.root.findAllByType(Text).filter((node) => typeof node.props.children === 'string'
    && (node.props.modifiers as Modifier[] | undefined)?.some((modifier) => modifier.$type === 'bold'));
  expect(runs.map((node) => node.props.children)).toEqual(['m', 'chez']);
  // A run with a font of its own would not take the line's size: 17 for the title, 13 for the detail.
  for (const run of runs) expect((run.props.modifiers as Modifier[]).map((modifier) => modifier.$type)).toEqual(['bold']);
});
