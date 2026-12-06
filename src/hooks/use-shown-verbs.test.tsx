import React, { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useShownVerbs, type ShownVerbs } from './use-shown-verbs';

let renderer: ReactTestRenderer;
let shown: ShownVerbs;

function Probe() {
  const value = useShownVerbs();
  useEffect(() => { shown = value; });
  return null;
}

/** A verb that ends when the test says, as tmux answers a split. */
function pending() {
  let end: (error?: Error) => void = () => {};
  const verb = () => new Promise<void>((resolve, reject) => { end = (error) => (error ? reject(error) : resolve()); });
  return { verb, end: (error?: Error) => act(async () => { end(error); }) };
}

beforeEach(async () => {
  await act(async () => { renderer = create(<Probe />); });
});
afterEach(async () => {
  await act(async () => { renderer.unmount(); });
});

it('says the verb from the tap until tmux answers it', async () => {
  const split = pending();
  let done: Promise<void> = Promise.resolve();
  await act(async () => { done = shown.showVerb('Splitting the Pane', split.verb); });
  expect(shown.doing).toBe('Splitting the Pane');

  await split.end();
  await done;
  expect(shown.doing).toBeUndefined();
});

it('says the newest of two verbs, and the older one again once the newest ends', async () => {
  const split = pending();
  const window = pending();
  await act(async () => { void shown.showVerb('Splitting the Pane', split.verb); });
  await act(async () => { void shown.showVerb('Making a Window', window.verb); });
  expect(shown.doing).toBe('Making a Window');

  await window.end();
  expect(shown.doing).toBe('Splitting the Pane');
});

it('stops saying a verb that tmux refused', async () => {
  const split = pending();
  let refusal: Promise<string | null> = Promise.resolve(null);
  await act(async () => {
    refusal = shown.showVerb('Splitting the Pane', split.verb).then(() => null, (error: Error) => error.message);
  });

  await split.end(new Error('no space for new pane'));
  expect(await refusal).toBe('no space for new pane');
  expect(shown.doing).toBeUndefined();
});
