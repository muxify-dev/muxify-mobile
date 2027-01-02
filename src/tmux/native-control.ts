import { requireNativeModule } from 'expo';

import type { ControlParser } from './control-protocol';

const { ControlParser: Parser } = requireNativeModule<{
  ControlParser: new () => ControlParser;
}>('PaneCore');

export function createControlParser(): ControlParser {
  return new Parser();
}

/** The visible rows and the same text with soft wraps joined. */
export function readSurfaceRows(tag: number): Promise<[string, string] | null> {
  return requireNativeModule<{ readRows(tag: number): Promise<[string, string] | null> }>('PaneCore').readRows(tag);
}

/** Answers when the terminal of a Surface has this grid. Text that it reads before has the wrong width. False when it did not get it. */
export function surfaceSized(tag: number, cols: number, rows: number): Promise<boolean> {
  return requireNativeModule<{ surfaceSized(tag: number, cols: number, rows: number): Promise<boolean> }>('PaneCore').surfaceSized(tag, cols, rows);
}

export interface PaneKeys {
  step(request: string): string;
}

export function createPaneKeys(): PaneKeys {
  const { PaneKeys: Keys } = requireNativeModule<{ PaneKeys: new () => PaneKeys }>('PaneCore');
  return new Keys();
}

export interface PaneBindings {
  step(request: string): string;
}

export function createPaneBindings(): PaneBindings {
  const { PaneBindings: Bindings } = requireNativeModule<{ PaneBindings: new () => PaneBindings }>('PaneCore');
  return new Bindings();
}

export interface PaneLink {
  step(previous: PaneLink, request: string): string;
}

export function createPaneLink(): PaneLink {
  const { PaneLink: Watch } = requireNativeModule<{ PaneLink: new () => PaneLink }>('PaneCore');
  return new Watch();
}

export function stepLane(request: string): string {
  return requireNativeModule<{ stepLane(input: string): string }>('PaneCore').stepLane(request);
}

export interface PaneSize {
  step(request: string): string;
}

export function createPaneSize(): PaneSize {
  const { PaneSize: Size } = requireNativeModule<{ PaneSize: new () => PaneSize }>('PaneCore');
  return new Size();
}

export interface PaneSwitch {
  step(input: string): string;
}

export function createPaneSwitch(): PaneSwitch {
  const { PaneSwitch: Switch } = requireNativeModule<{ PaneSwitch: new () => PaneSwitch }>('PaneCore');
  return new Switch();
}

export interface LoadingAnimation {
  firstPassMs(): number;
  frame(elapsedMs: number, columns: number, rows: number, reduceMotion: boolean): string;
}

export function createLoadingAnimation(): LoadingAnimation {
  const { LoadingAnimation: Animation } = requireNativeModule<{
    LoadingAnimation: new () => LoadingAnimation;
  }>('PaneCore');
  return new Animation();
}
