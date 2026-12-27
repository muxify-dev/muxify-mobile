import { requireNativeModule } from 'expo';

import type { ControlParser } from './control-protocol';

const { ControlParser: Parser } = requireNativeModule<{
  ControlParser: new () => ControlParser;
}>('PaneCore');

export function createControlParser(): ControlParser {
  return new Parser();
}
