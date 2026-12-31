import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import GoToScreen from '@/app/go-to';
import { placeTabRoute } from '@/browser/place-tab-route';
import type { KeyboardHandlers } from '@/keyboard/key-commands';
import type { PlaceTab } from '@/storage/records';

jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({}) }));

// The route name of the screen under the sheet.
let mockUnder = 'terminal';
let mockKeys: KeyboardHandlers = {};
let mockEntered: (tab: PlaceTab | null) => void = () => {};
const mockOpen = jest.fn();
const mockCopy = jest.fn();
/** What the sheet's rows do with the folder of a row. */
let mockPaths: { copy: (path: string) => void; paste: ((path: string) => void) | null } | undefined;
const mockRouter = { back: jest.fn(), dismiss: jest.fn(), dismissTo: jest.fn(), replace: jest.fn() };

jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-router', () => {
  const React = require('react');
  return {
    ...require('@/test-support/toolbar').mockStack,
    useRouter: () => mockRouter,
    useLocalSearchParams: () => ({ hostId: 'host' }),
    useNavigation: () => ({ getState: () => ({ routes: [{ name: 'index' }, { name: mockUnder }, { name: 'go-to' }] }) }),
    useFocusEffect: (effect: () => void) => { React.useEffect(effect, [effect]); },
  };
});
jest.mock('expo-router/react-navigation', () => ({
  useNavigationState: (select: (state: { routes: { name: string }[] }) => unknown) =>
    select({ routes: [{ name: 'index' }, { name: mockUnder }, { name: 'go-to' }] }),
}));
jest.mock('@expo/ui/swift-ui', () => ({
  Form: 'Form', Host: 'Host', Section: 'Section', TextField: 'TextField',
  useNativeState: (value: string) => ({ value }),
}));
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, { get: (_, name) => (value: unknown) => ({ name, value }) }));
jest.mock('@/components/go-to-rows', () => ({
  useCopyPath: () => ({ copy: mockCopy, result: null }),
  GoToRows: ({ paths }: { paths: typeof mockPaths }) => { mockPaths = paths; return null; },
}));
jest.mock('@/hooks/use-host-listing', () => ({ useHostListing: () => ({}) }));
jest.mock('@/hooks/use-host-records', () => ({ useHostRecords: () => ({ host: undefined, recent: [] }) }));
jest.mock('@/hooks/use-go-to', () => ({
  useGoTo: ({ onEntered }: { onEntered: (tab: PlaceTab | null) => void }) => {
    mockEntered = onEntered;
    return { hostEntry: { notices: [] }, keys: { 'list-down': jest.fn() }, open: mockOpen, change: jest.fn(), submit: jest.fn(), pick: { write: { kind: 'idle' } } };
  },
}));
jest.mock('@/keyboard/key-commands', () => ({ useScreenKeyboardShortcuts: (handlers: KeyboardHandlers) => { mockKeys = handlers; } }));
jest.mock('@/settings/settings-context', () => ({
  useSettings: () => ({ appearance: 'dark', palette: require('@/constants/app-theme').CHROME }),
}));
jest.mock('@/tmux/attach-context', () => ({
  useCurrentAttach: () => ({ hostId: 'host' }),
  useAttachState: () => ({ sessionName: 'api' }),
}));

let renderer: ReactTestRenderer;
const TAB: PlaceTab = { url: 'https://example.com/', page: 'https://example.com/a', scrollY: 120, window: '@1' };

beforeEach(() => {
  jest.clearAllMocks();
  mockUnder = 'terminal';
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => { await act(async () => renderer?.unmount()); });

async function mount() {
  await act(async () => { renderer = create(<GoToScreen />); });
}

describe('the Go to sheet', () => {
  it('opens Go to at once, with the List Keys', async () => {
    await mount();

    expect(mockOpen).toHaveBeenCalledWith('all');
    expect(mockKeys['list-down']).toBeDefined();
  });

  it('goes back to the screen under it on Escape, and goes nowhere else', async () => {
    await mount();
    await act(async () => { mockKeys['list-close']!(); });

    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('ends on the Terminal Screen under it when a pick has no Tab', async () => {
    await mount();
    await act(async () => { mockEntered(null); });

    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/terminal');
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('takes the place of the Web View under it with the Terminal Screen when a pick has no Tab', async () => {
    mockUnder = 'web-view';
    await mount();
    await act(async () => { mockEntered(null); });

    expect(mockRouter.dismiss).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledWith('/terminal');
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });

  it.each(['terminal', 'web-view'])('takes the place of the %s under it with the page of the Place\'s Tab', async (under) => {
    mockUnder = under;
    await mount();
    await act(async () => { mockEntered(TAB); });

    expect(mockRouter.dismiss).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledWith(placeTabRoute(TAB));
  });

  it('closes with the path for the Terminal Screen under it on Paste Path', async () => {
    await mount();
    await act(async () => { mockPaths!.paste!('/work/my notes'); });

    expect(mockRouter.dismissTo).toHaveBeenCalledWith({ pathname: '/terminal', params: { pastePath: '/work/my notes' } });
  });

  it('offers no Paste Path over the Web View, which has no Pane', async () => {
    mockUnder = 'web-view';
    await mount();

    expect(mockPaths!.paste).toBeNull();
    expect(mockPaths!.copy).toBe(mockCopy);
  });
});
