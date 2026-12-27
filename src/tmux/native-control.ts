import { requireNativeModule } from 'expo';

import type { ControlParser } from './control-protocol';

const { ControlParser: Parser } = requireNativeModule<{
  ControlParser: new () => ControlParser;
}>('PaneCore');

export function createControlParser(): ControlParser {
  return new Parser();
}

export interface PaneKeys {
  step(request: string): string;
}

export function createPaneKeys(): PaneKeys {
  const { PaneKeys: Keys } = requireNativeModule<{ PaneKeys: new () => PaneKeys }>('PaneCore');
  return new Keys();
}
