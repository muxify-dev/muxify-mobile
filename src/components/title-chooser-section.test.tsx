import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { TitleChooserSection } from './title-chooser-section';

/** The Title chooser section of Settings, with SwiftUI's views as named host elements. */

jest.mock('@expo/ui/swift-ui', () => {
  const react = require('react');
  const view = (name: string) => ({ children, ...props }: { children?: React.ReactNode }) =>
    react.createElement(name, props, children);
  return {
    Button: view('Button'), HStack: view('HStack'), Image: view('Image'), Section: view('Section'),
    Spacer: view('Spacer'), Text: view('Text'), VStack: view('VStack'),
  };
});
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, { get: (_, name) => (value: unknown) => ({ name, value }) }));
jest.mock('@/components/tappable-row', () => ({ TAPPABLE_ROW: null }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));
let mockHosts: { id: string; displayName: string }[] = [];
jest.mock('@/storage/device-store', () => ({ deviceHostStore: () => ({ load: () => Promise.resolve({ hosts: mockHosts }) }) }));
jest.mock('@/settings/settings-context', () => ({
  useSettings: () => ({ settings: { chooserListPreferences: { mac: ['topics', 'windows'] } } }),
}));

const palette = require('@/constants/app-theme').CHROME;
let renderer: ReactTestRenderer;
const mount = () => act(async () => { renderer = create(<TitleChooserSection palette={palette} />); });
const texts = () => renderer.root.findAllByType('Text' as never).map((node) => node.props.children);
afterEach(async () => { await act(async () => renderer?.unmount()); mockPush.mockClear(); });

it('has a row for each Host that names the lists it shows, and opens them for that Host', async () => {
  mockHosts = [{ id: 'mac', displayName: 'Mac' }, { id: 'box', displayName: 'Box' }];
  await mount();

  expect(texts()).toEqual(expect.arrayContaining(['Mac', 'Topics, Windows', 'Box', 'Windows']));
  const box = renderer.root.findAllByType('Button' as never)[1]!;
  await act(async () => box.props.onPress());
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/chooser-lists', params: { hostId: 'box' } });
});

it('says in its footer how to get a row when there is no Host, and has no row', async () => {
  mockHosts = [];
  await mount();
  const section = renderer.root.findByType('Section' as never);
  expect(section.findAllByType('Button' as never)).toHaveLength(0);
  expect(section.props.footer.props.children).toMatch(/Add a Host or turn one on in Hosts to choose its lists\.$/);
});
