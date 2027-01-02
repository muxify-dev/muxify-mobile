import { act, create } from 'react-test-renderer';

import ReturnScreen from '@/app/return-to';
import type { Host } from '@/storage/records';
import { AttachProvider, useAttachHolder } from '@/tmux/attach-context';
import type { AttachHolder } from '@/tmux/attach-holder';

const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace };
const mockOpenAttach = jest.fn();
const mockHost: Host = { id: 'mac', displayName: 'Mac', address: 'mac', port: 22, identityId: 'key' };
const mockSettings = { palette: {}, settings: { zoomMultipaneWindows: false }, terminal: {} };
const mockParams = { hostId: 'mac', session: 'old', topicId: '', name: 'Board', url: 'http://mac/', page: 'http://mac/', window: '@1', scrollY: '0' };

jest.mock('expo-router', () => ({ useIsFocused: () => true, useLocalSearchParams: () => mockParams, useRouter: () => mockRouter }));
jest.mock('@/hooks/use-keyboard', () => ({ subscribeKeyboard: () => () => {} }));
jest.mock('@/hooks/use-cover-action', () => ({ useCoverAction: () => () => {} }));
jest.mock('@/hooks/use-route-session', () => ({ sessionVisit: () => async () => ['old', 'new'] }));
jest.mock('@/navigation/use-back-name', () => ({ useBackName: () => {} }));
jest.mock('@/components/connection-screen', () => ({ ConnectionScreen: () => null }));
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('@/storage/device-store', () => ({ deviceHostStore: () => ({ load: async () => ({ hosts: [mockHost], places: [] }) }) }));
jest.mock('@/settings/settings-context', () => ({ useSettings: () => mockSettings }));
jest.mock('@/tmux/attach', () => ({ openAttach: (...args: unknown[]) => mockOpenAttach(...args) }));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({ openConnection: jest.fn() }) }));
jest.mock('@/topics/read-topic', () => ({}));
jest.mock('@/topics/unread-on-visit', () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('goes back to the earlier Session when Back comes before the Session of the link has opened', async () => {
  let sessionName = 'old';
  let answer = () => {};
  mockOpenAttach.mockReturnValue({
    hostId: 'mac',
    state: () => ({ phase: { kind: 'connected' }, typing: { kind: 'open' }, sessionName, topic: null }),
    setKeyboard: () => {}, coloursChanged: () => {}, keyBindingsChanged: () => {},
    // tmux answers the first switch late, and the others at once.
    switchSession: async (to: { sessionName: string }) => {
      if (to.sessionName === 'new') await new Promise<void>((resolve) => { answer = resolve; });
      sessionName = to.sessionName;
    },
  });
  let holder!: AttachHolder;
  function Holder() { holder = useAttachHolder(); return null; }
  const open = (session: string) => holder.open({ host: mockHost, destination: { sessionName: session, topic: null }, zoomed: false });
  const screens = (back: boolean) => <AttachProvider><Holder />{back && <ReturnScreen />}</AttachProvider>;

  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(screens(false)); });
  await act(async () => { await open('old'); });
  let link!: Promise<unknown>;
  await act(async () => { link = open('new').catch(() => undefined); });
  await act(async () => { renderer.update(screens(true)); });
  await act(async () => { answer(); await link; });

  expect(sessionName).toBe('old');
  expect(mockReplace).toHaveBeenCalledTimes(1);
  expect(mockReplace).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/web-view' }));
  await act(async () => renderer.unmount());
});
