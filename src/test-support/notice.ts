import type { ReactTestInstance, ReactTestRenderer } from 'react-test-renderer';

/** The Banner's layer of a screen under test, or undefined while the screen shows no NoticeLayer. */
const top = (renderer: ReactTestRenderer): ReactTestInstance | undefined =>
  renderer.root.findAll((node) => node.props.testID === 'notice-top')[0];

/** What the Banner of the screen says: its title and body. */
export const noticeTexts = (renderer: ReactTestRenderer): unknown[] =>
  top(renderer)?.findAllByType('Text' as never).map((node) => node.props.children) ?? [];

const pressables = (renderer: ReactTestRenderer) =>
  top(renderer)?.findAll((node) => typeof node.props.onPress === 'function' && typeof node.props.accessibilityLabel === 'string') ?? [];

/** What VoiceOver calls each button in the Banner. */
export const noticeLabels = (renderer: ReactTestRenderer): string[] =>
  pressables(renderer).map((node) => node.props.accessibilityLabel as string);

/** The button in the Banner that VoiceOver calls `label`. */
export const noticeButton = (renderer: ReactTestRenderer, label: string): ReactTestInstance | undefined =>
  pressables(renderer).find((node) => node.props.accessibilityLabel === label);
