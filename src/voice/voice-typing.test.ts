import { createVoiceTyping, type VoiceEngine } from './voice-typing';

/** The Drafts of one Composer, as voice typing sees them. */
function fakeDrafts(text = '') {
  const texts = new Map([['%1', text]]);
  const listeners = new Set<() => void>();
  return {
    draft: (paneId: string) => ({ text: texts.get(paneId) ?? '' }),
    edit(paneId: string, next: string) { texts.set(paneId, next); listeners.forEach((listener) => listener()); },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

function setUp({ text = '', missing = 0 } = {}) {
  let say: (heard: { text: string; soft: number }) => void = () => {};
  let lose = () => {};
  const engine = {
    missingBytes: jest.fn(async () => missing),
    download: jest.fn(async () => {}),
    askMicrophone: jest.fn(async (): Promise<boolean> => true),
    start: jest.fn(async () => {}),
    finish: jest.fn(async () => ({ text: 'run the tests', language: 'en' })),
    rewrite: jest.fn(async () => 'ран зе тестс'),
    forget: jest.fn(async () => {}),
    onText: (listener: typeof say) => { say = listener; },
    onLost: (listener: () => void) => { lose = listener; },
    onDownload: () => {},
  } satisfies VoiceEngine;
  const drafts = fakeDrafts(text);
  const voice = createVoiceTyping(engine);
  return { engine, drafts, voice, say: (heard: { text: string; soft: number }) => say(heard), lose: () => lose(), text: () => drafts.draft('%1').text };
}

it('writes the speech after the text that the Draft holds, and the last text takes the place of the first', async () => {
  const { voice, drafts, say, text } = setUp({ text: 'Please' });
  await voice.tap(drafts, '%1');
  say({ text: 'run a test', soft: 4 });
  expect(text()).toBe('Please run a test');
  expect(voice.state()).toMatchObject({ kind: 'listening', soft: 4 });

  await voice.tap(drafts, '%1');
  expect(text()).toBe('Please run the tests');
  expect(voice.state()).toMatchObject({ kind: 'heard', language: 'en' });
});

it('puts the Draft back as it was when the user throws the recording away', async () => {
  const { voice, drafts, say, text, engine } = setUp({ text: 'Please' });
  await voice.tap(drafts, '%1');
  say({ text: 'run', soft: 0 });
  voice.cancel();
  expect(text()).toBe('Please');
  expect(voice.state().kind).toBe('idle');
  expect(engine.forget).toHaveBeenCalled();
});

it('ends when the user types, and keeps what the user typed', async () => {
  const { voice, drafts, say, text, engine } = setUp();
  await voice.tap(drafts, '%1');
  say({ text: 'run', soft: 0 });
  drafts.edit('%1', 'run!');
  say({ text: 'run the tests', soft: 0 });
  expect(text()).toBe('run!');
  expect(voice.state().kind).toBe('idle');
  expect(engine.forget).toHaveBeenCalled();
});

it('writes the same recording again in the language that the user picks, until the Draft changes', async () => {
  const { voice, drafts, text, engine } = setUp({ text: 'Please' });
  await voice.tap(drafts, '%1');
  await voice.finish();
  await voice.rewrite('ru');
  expect(engine.rewrite).toHaveBeenCalledWith('ru');
  expect(text()).toBe('Please ран зе тестс');
  expect(voice.state()).toMatchObject({ kind: 'heard', language: 'ru', rewriting: false });

  drafts.edit('%1', '');
  expect(voice.state().kind).toBe('idle');
});

it('keeps the text and its language when the picked one gives no words', async () => {
  const { voice, drafts, text, engine } = setUp();
  await voice.tap(drafts, '%1');
  await voice.finish();
  engine.rewrite.mockResolvedValueOnce('');
  await voice.rewrite('es');
  expect(text()).toBe('run the tests');
  expect(voice.state()).toMatchObject({ kind: 'heard', language: 'en', noWordsIn: 'es', rewriting: false });
});

it('drops a new text that comes after the user sent the old one', async () => {
  const { voice, drafts, text, engine } = setUp();
  await voice.tap(drafts, '%1');
  await voice.finish();
  let answer = (_: string) => {};
  engine.rewrite.mockImplementationOnce(() => new Promise<string>((resolve) => { answer = resolve; }));
  const rewriting = voice.rewrite('es');
  drafts.edit('%1', '');
  answer('tarde');
  await rewriting;
  expect(text()).toBe('');
});

it('offers the download first, and does not record until the next tap', async () => {
  const { voice, drafts, engine } = setUp({ missing: 107_000_000 });
  await voice.tap(drafts, '%1');
  expect(voice.state()).toMatchObject({ kind: 'offer', bytes: 107_000_000 });
  await voice.download();
  expect(voice.state().kind).toBe('idle');
  expect(engine.start).not.toHaveBeenCalled();
});

it('says each problem and leaves the Draft as it was', async () => {
  const { voice, drafts, text, engine } = setUp({ text: 'Please' });
  engine.askMicrophone.mockResolvedValueOnce(false);
  await voice.tap(drafts, '%1');
  expect(voice.state()).toMatchObject({ kind: 'problem', problem: 'no-permission' });

  engine.finish.mockResolvedValueOnce({ text: '', language: '' });
  await voice.tap(drafts, '%1');
  await voice.finish();
  expect(voice.state()).toMatchObject({ kind: 'problem', problem: 'nothing-heard' });
  expect(text()).toBe('Please');
});

it('keeps the text when iOS takes the microphone, and when the Composer goes away', async () => {
  const { voice, drafts, lose, text } = setUp();
  await voice.tap(drafts, '%1');
  lose();
  await Promise.resolve();
  await Promise.resolve();
  expect(text()).toBe('run the tests');

  drafts.edit('%1', '');
  await voice.tap(drafts, '%1');
  await voice.leave(drafts, '%1');
  expect(text()).toBe('run the tests');
  expect(voice.state().kind).toBe('idle');
});

it('keeps the last words when the Composer goes away right after ✓', async () => {
  const { voice, drafts, text, engine } = setUp();
  await voice.tap(drafts, '%1');
  let answer = (_: { text: string; language: string }) => {};
  engine.finish.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  const ended = voice.finish();
  const left = voice.leave(drafts, '%1');
  answer({ text: 'run the tests', language: 'en' });
  await Promise.all([ended, left]);
  expect(text()).toBe('run the tests');
  expect(voice.state().kind).toBe('idle');
  expect(engine.forget).toHaveBeenCalled();
});

it.each([
  ['', 'Please run all the tests again now'],
  ['run.', 'Please run all the tests again now'],
  ['Run all the tests again, now.', 'Please Run all the tests again, now.'],
])('keeps the text that the user saw when ✓ gives much less: %p', async (final, expected) => {
  const { voice, drafts, say, text, engine } = setUp({ text: 'Please' });
  await voice.tap(drafts, '%1');
  say({ text: 'run all the tests again now', soft: 4 });
  engine.finish.mockResolvedValueOnce({ text: final, language: 'en' });
  await voice.finish();
  expect(text()).toBe(expected);
  expect(voice.state()).toMatchObject({ kind: 'heard', language: 'en' });
});

it('closes the microphone when the user ended it before it opened', async () => {
  const { voice, drafts, engine } = setUp();
  let open = () => {};
  engine.start.mockImplementationOnce(() => new Promise<void>((resolve) => { open = resolve; }));
  const tapped = voice.tap(drafts, '%1');
  while (!engine.start.mock.calls.length) await Promise.resolve();
  voice.cancel();
  const before = engine.forget.mock.calls.length;
  open();
  await tapped;
  expect(engine.forget.mock.calls.length).toBe(before + 1);
  expect(voice.state().kind).toBe('idle');
});
