import { act, renderHook } from '@testing-library/react-native';

import { useGoTo } from './use-go-to';

const mockAskFolders = jest.fn();
const mockAskHost = jest.fn();

jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void) => { jest.requireActual('react').useEffect(effect, [effect]); },
}));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({}) }));
jest.mock('./use-go-to-paths', () => {
  const handle = (ask: (query: string) => void) => ({ ask, forget: jest.fn(), isPending: false, error: null, data: undefined, dataKey: undefined });
  const folders = handle((query) => mockAskFolders(query));
  const host = handle((query) => mockAskHost(query));
  return { useGoToPaths: () => folders, useHostGoTo: () => host, rankedPaths: () => ({ query: '', rows: [] }) };
});
jest.mock('./use-host-entry', () => ({ useHostEntry: () => ({ cancel: undefined }) }));
jest.mock('./use-go-to-pick', () => ({ useGoToPick: () => ({ write: { kind: 'idle' } }) }));

type Listing = Parameters<typeof useGoTo>[0]['hostListing'];
const field = { end: () => {} };
const onEntered = () => {};
const listing = (hostRanksGoTo: boolean) => ({
  listing: { phase: 'read', sessions: [] },
  topics: { kind: 'listed', snapshot: { topics: [], dormant: [], unassigned: [] } },
  sessionsOnly: false, hostRanksGoTo, problem: null, outage: null,
}) as unknown as Listing;

describe('useGoTo', () => {
  it('asks the Host for its ranked rows when the focus calls the open of a render that did not know the Host yet', async () => {
    const { result, rerender } = await renderHook(
      ({ ranks }: { ranks: boolean }) => useGoTo({
        hostId: 'host', host: undefined, recent: [], hostListing: listing(ranks), attachedSession: '0', field, onEntered,
      }),
      { initialProps: { ranks: false } },
    );
    const firstOpen = result.current.open;
    await rerender({ ranks: true });
    await act(async () => firstOpen('all'));

    expect(mockAskHost).toHaveBeenCalledWith('');
    expect(mockAskFolders).not.toHaveBeenCalled();
  });
});
