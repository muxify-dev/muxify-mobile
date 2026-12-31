/* eslint-disable @typescript-eslint/no-require-imports -- jest.mock factories call these before any import of the test runs. */

interface NativeProps { children?: unknown; data?: readonly unknown[]; keyExtractor?: (item: unknown, index: number) => string }

/**
 * A native element: a host element with the name, whose sub-elements
 * (`ContextMenu.Items`) are named the same way. Views in its props, as a
 * Section's `header`, render before its children, as iOS shows them.
 */
export function mockNativeElement(name: string): unknown {
  // One component for each name: a new one at each access would be a new element type in each render, which mounts its children again.
  // On the function itself: the jest.mock factories call this before the module's own lines run.
  const elements = (mockNativeElement as { made?: Map<string, unknown> }).made ??= new Map<string, unknown>();
  const made = elements.get(name);
  if (made !== undefined) return made;
  const React = require('react') as typeof import('react');
  // `List.ForEach` takes `data` and a function that draws a row. Each row is a direct child of the list, in the order of `data`.
  const rowsOf = ({ data, keyExtractor, children }: NativeProps) =>
    typeof children === 'function' && data && keyExtractor
      ? data.map((item, index) => React.cloneElement(children({ item, index }) as React.ReactElement, { key: keyExtractor(item, index) }))
      : undefined;
  const element = (given: NativeProps) => {
    const props = { ...given, children: rowsOf(given) ?? given.children };
    const slots = Object.entries(props).filter(([key, value]) => key !== 'children' && React.isValidElement(value));
    if (slots.length === 0) return React.createElement(name, props);
    return React.createElement(name, props, ...slots.map(([key, value]) => React.cloneElement(value as React.ReactElement, { key: `slot:${key}` })), props.children as React.ReactNode);
  };
  element.displayName = name;
  const proxy = new Proxy(element, {
    get: (target, key) => (typeof key === 'string' && /^[A-Z]/.test(key) ? mockNativeElement(`${name}.${key}`) : Reflect.get(target, key)),
  });
  elements.set(name, proxy);
  return proxy;
}

/** A module whose every export is a native element, as the accessibility tree would show it. */
export function mockNativeElements(hooks: Record<string, unknown> = {}): object {
  return new Proxy(hooks, {
    get: (target, key) => {
      if (key in target) return target[key as string];
      return typeof key === 'string' && /^[A-Z]/.test(key) ? mockNativeElement(key) : undefined;
    },
  });
}


/** `useNativeState` for a test: a value that keeps across renders, written through `.value` or `set`, as the native one is. */
export function useMockNativeState<T>(initial: T): { value: T; get: () => T; set: (value: T) => void } {
  const { useRef } = require('react') as typeof import('react');
  const state = useRef<{ value: T; get: () => T; set: (value: T) => void } | null>(null);
  if (state.current === null) {
    const made = { value: initial, get: () => made.value, set: (value: T) => { made.value = value; } };
    state.current = made;
  }
  return state.current;
}
