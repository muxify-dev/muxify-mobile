import type { MessageId } from '@/outbox/key-lane';

import { createComposer } from './composer';
import { bubbleOf } from './handoff';
import type { AttachmentFile, ComposerDestination, Say, SayEnd } from './types';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function file(name = 'image.png'): AttachmentFile {
  return { id: `id-${name}`, uri: `file:///${name}`, name, size: 10, image: true,
    open: () => { throw new Error('unused'); }, dispose: jest.fn() };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function setup(over: Partial<ComposerDestination> = {}) {
  const deliver = jest.fn((_text: string, _id: MessageId) => {});
  const upload = jest.fn(async (attachment: AttachmentFile) => `/home/me/${attachment.name}`);
  const say = jest.fn((_say: Say, _request: string, _onEnd: (end: SayEnd) => void) => {});
  const destination = jest.fn((): ComposerDestination => ({ deliver, upload, say, ...over }));
  return { composer: createComposer(destination), deliver, upload, say, destination };
}

it('keeps independent drafts and clears only the submitted Pane after all uploads', async () => {
  const { composer, deliver, destination } = setup();
  const first = file("a 'quoted'.png");
  const second = file('b.pdf');
  composer.edit('%1', 'Explain these\nincluding details');
  composer.edit('%2', 'another draft');
  composer.add('%1', first.name, async () => first);
  composer.add('%1', second.name, async () => second);
  await tick();
  await composer.send('%1');
  expect(destination).toHaveBeenCalledWith('%1');
  expect(deliver.mock.calls[0][0]).toBe("Explain these\nincluding details\n'/home/me/a '\\''quoted'\\''.png' '/home/me/b.pdf'");
  composer.settle('%1', deliver.mock.calls[0][1], { kind: 'delivered' });
  expect(composer.draft('%1').text).toBe('');
  expect(composer.draft('%1').attachments).toEqual([]);
  expect(composer.draft('%2').text).toBe('another draft');
  expect(first.dispose).toHaveBeenCalledTimes(1);
});

it('does not deliver any message when a later attachment fails, and permits retry', async () => {
  let attempts = 0;
  const { composer, deliver } = setup({ upload: async () => {
    if (++attempts === 2) throw new Error('Disk full');
    return '/tmp/upload';
  } });
  const image = file();
  composer.edit('%1', 'kept');
  composer.add('%1', 'a', async () => image);
  composer.add('%1', 'b', async () => file('b'));
  await tick();
  await composer.send('%1');
  expect(deliver).not.toHaveBeenCalled();
  expect(composer.draft('%1')).toMatchObject({ text: 'kept', phase: { kind: 'idle' }, message: 'Disk full' });
  expect(image.dispose).not.toHaveBeenCalled();
  await composer.send('%1');
  expect(deliver).toHaveBeenCalledTimes(1);
});

it('cancels before delivery even if an interrupted upload resolves late', async () => {
  const transfer = deferred<string>();
  const { composer, deliver } = setup({ upload: () => transfer.promise });
  composer.add('%1', 'a', async () => file());
  await tick();
  const sending = composer.send('%1');
  composer.interrupt();
  transfer.resolve('/tmp/upload');
  await sending;
  expect(deliver).not.toHaveBeenCalled();
  expect(composer.draft('%1').attachments).toHaveLength(1);
  expect(composer.draft('%1').phase).toEqual({ kind: 'idle' });
});

it('hands the message to the Pane once, after the uploads', async () => {
  const transfer = deferred<string>();
  const { composer, deliver } = setup({ upload: () => transfer.promise });
  composer.edit('%1', 'important message');
  composer.add('%1', 'a', async () => file());
  await tick();
  const sending = composer.send('%1');
  await tick();
  expect(deliver).not.toHaveBeenCalled();
  expect(composer.draft('%1')).toMatchObject({ text: '', phase: { kind: 'uploading' } });
  expect(composer.pending('%1')).toMatchObject([{ text: 'important message' }]);
  transfer.resolve('/tmp/upload');
  await sending;
  expect(deliver.mock.calls).toEqual([["important message\n'/tmp/upload'", expect.any(String)]]);
  await composer.send('%1');
  expect(deliver).toHaveBeenCalledTimes(1);
});

describe('a message in the Lane', () => {
  async function sent() {
    const run = setup();
    const image = file();
    run.composer.edit('%1', 'ls -la');
    run.composer.add('%1', 'a', async () => image);
    await tick();
    await run.composer.send('%1');
    return { ...run, image, id: run.deliver.mock.calls[0][1] };
  }

  it('empties the Draft at Send, and the text waits in the Pane\'s bubble until the Lane settles it', async () => {
    const { composer, deliver, image } = await sent();
    expect(composer.draft('%1')).toMatchObject({ text: '', attachments: [], phase: { kind: 'idle' } });
    expect(composer.pending('%1')).toMatchObject([{ at: 'pending', text: 'ls -la', lane: { kind: 'paste' } }]);
    composer.edit('%1', 'next');
    await composer.send('%1');
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(image.dispose).not.toHaveBeenCalled();
  });

  it('drops the bubble when tmux confirms the message on the Pane', async () => {
    const { composer, image, id } = await sent();
    composer.settle('%1', id, { kind: 'delivered' });
    expect(composer.draft('%1')).toMatchObject({ text: '', attachments: [], phase: { kind: 'idle' } });
    expect(composer.pending('%1')).toEqual([]);
    expect(image.dispose).toHaveBeenCalledTimes(1);
  });

  it('hands a discarded message back to the Draft, to edit and send again, and says why', async () => {
    const { composer, deliver, image, id } = await sent();
    composer.settle('%1', id, { kind: 'discarded', reason: 'pane-gone' });
    expect(composer.draft('%1')).toMatchObject({
      text: 'ls -la',
      attachments: [expect.objectContaining({ phase: 'ready' })],
      phase: { kind: 'idle' },
      message: 'Not sent: the Pane is gone. The Draft is kept.',
    });
    expect(composer.pending('%1')).toEqual([]);
    expect(image.dispose).not.toHaveBeenCalled();
    composer.edit('%1', 'ls');
    await composer.send('%1');
    expect(deliver.mock.calls[1][0]).toBe("ls\n'/home/me/image.png'");
    expect(deliver.mock.calls[1][1]).not.toBe(id);
  });

  it('puts the text of a discarded message before what the user typed since', async () => {
    const { composer, id } = await sent();
    composer.edit('%1', 'and then');
    composer.settle('%1', id, { kind: 'discarded', reason: 'pane-gone' });
    expect(composer.draft('%1').text).toBe('and then\nls -la');
  });

  it('only drops the bubble when the user takes the message from the Lane: the keys are theirs now', async () => {
    const { composer, id } = await sent();
    composer.settle('%1', id, { kind: 'taken' });
    expect(composer.pending('%1')).toEqual([]);
    expect(composer.draft('%1')).toMatchObject({ text: '', phase: { kind: 'idle' } });
  });

  it('does not change for the fate of another message', async () => {
    const { composer } = await sent();
    composer.settle('%1', 'other' as MessageId, { kind: 'delivered' });
    expect(composer.pending('%1')).toHaveLength(1);
  });
});

it('blocks duplicate Send and edits during an upload', async () => {
  const transfer = deferred<string>();
  const { composer, deliver } = setup({ upload: () => transfer.promise });
  composer.edit('%1', 'original');
  composer.add('%1', 'a', async () => file());
  await tick();
  const sending = composer.send('%1');
  await composer.send('%1');
  composer.edit('%1', 'changed');
  transfer.resolve('/tmp/upload');
  await sending;
  expect(deliver).toHaveBeenCalledTimes(1);
  expect(deliver.mock.calls[0][0]).toContain('original');
});

it('disposes an attachment whose preparation finishes after removal, and keeps one that finishes after the Attach closed', async () => {
  const { composer } = setup();
  const pending = deferred<AttachmentFile>();
  const image = file();
  const released = jest.fn();
  composer.add('%1', 'a', () => pending.promise, released);
  composer.remove('%1', composer.draft('%1').attachments[0].id);
  pending.resolve(image);
  await tick();
  expect(image.dispose).toHaveBeenCalledTimes(1);
  expect(released).toHaveBeenCalledTimes(1);
  expect(composer.draft('%1').attachments).toEqual([]);
  const late = deferred<AttachmentFile>();
  const other = file('other');
  composer.add('%1', 'b', () => late.promise);
  composer.detach();
  late.resolve(other);
  await tick();
  expect(other.dispose).not.toHaveBeenCalled();
  expect(composer.draft('%1').attachments).toMatchObject([{ name: 'other', phase: 'ready' }]);
});

it('drops a paste that the closed Lane did not settle, and still hears how a Say ended', async () => {
  const { composer, say } = setup();
  const image = file();
  composer.edit('%1', 'pasted');
  composer.add('%1', image.name, async () => image);
  await tick();
  await composer.send('%1');
  composer.edit('%2', 'said');
  await composer.send('%2', { id: 'c1', agent: 'claude', count: 0, verbs: ['say'] });
  composer.detach();
  expect(composer.pending('%1')).toEqual([]);
  expect(image.dispose).toHaveBeenCalledTimes(1);
  expect(composer.pending('%2')).toMatchObject([{ text: 'said' }]);
  say.mock.calls[0][2]({ kind: 'refused', reason: 'no Agent' });
  expect(composer.draft('%2').text).toBe('said');
});

it('keeps failed preparations removable and retryable and refuses Send until ready', async () => {
  const { composer, deliver } = setup();
  let attempts = 0;
  composer.add('%1', 'a', async () => {
    if (++attempts === 1) throw new Error('provider unavailable');
    return file();
  });
  await tick();
  await composer.send('%1');
  expect(deliver).not.toHaveBeenCalled();
  const attachment = composer.draft('%1').attachments[0];
  expect(attachment.phase).toBe('failed');
  composer.retry('%1', attachment.id);
  await tick();
  await composer.send('%1');
  expect(deliver).toHaveBeenCalledTimes(1);
});

describe('moving a Draft to another Pane', () => {
  it('fills an empty Draft with the text and attachments, and empties the Draft it came from', async () => {
    const { composer } = setup();
    const image = file();
    composer.edit('%5', 'deploy');
    composer.add('%5', image.name, async () => image);
    await tick();

    expect(composer.move('%5', '%1')).toBe(true);
    expect(composer.draft('%1')).toMatchObject({ text: 'deploy', attachments: [{ name: image.name, phase: 'ready' }] });
    expect(composer.draft('%5')).toMatchObject({ text: '', attachments: [] });
    expect(image.dispose).not.toHaveBeenCalled();
  });

  it('puts the text on a new line after the text the Draft has', () => {
    const { composer } = setup();
    composer.edit('%1', 'echo');
    composer.edit('%5', 'deploy');
    expect(composer.move('%5', '%1')).toBe(true);
    expect(composer.draft('%1').text).toBe('echo\ndeploy');
  });

  it('moves nothing into a Draft that takes no edit', async () => {
    const { composer } = setup({ upload: () => new Promise<string>(() => {}) });
    composer.add('%1', 'a', async () => file());
    await tick();
    void composer.send('%1');
    composer.edit('%5', 'deploy');
    expect(composer.move('%5', '%1')).toBe(false);
    expect(composer.draft('%5').text).toBe('deploy');
  });
});

describe('a Pending Message', () => {
  const agent = { id: 'c1', agent: 'claude', count: 4, verbs: [] };
  const lines = (composer: ReturnType<typeof setup>['composer']) =>
    composer.pending('%1').map((one) => `${bubbleOf(one)?.text}${bubbleOf(one)?.sent ? '' : ' (sending)'}`);
  const userEntry = (index: number) => ({
    index, at: null, role: 'user' as const, tool: null, text: 'as the Agent wrote it', call: null, threads: [], clipped: null, meta: null, turn: index, notice: null,
  });

  it('shows a Send from the Chat View at once, as sent when the Lane delivers it, until the Transcript has it', async () => {
    const { composer, deliver } = setup();
    composer.edit('%1', 'Run the tests');
    composer.add('%1', 'a.png', async () => file('a.png'));
    await tick();
    const sending = composer.send('%1', agent);
    expect(lines(composer)).toEqual(['Run the tests\na.png (sending)']);
    await sending;
    composer.settle('%1', deliver.mock.calls[0][1], { kind: 'delivered' });
    expect(lines(composer)).toEqual(['Run the tests\na.png']);
    composer.reconcile('%1', { id: 'c1', agent: 'claude', entries: [userEntry(3)] });
    expect(lines(composer)).toEqual(['Run the tests\na.png']);
    composer.reconcile('%1', { id: 'c1', agent: 'claude', entries: [userEntry(3), userEntry(4)] });
    expect(composer.pending('%1')).toEqual([]);
  });

  it('goes when the Lane discards the message or the user takes it back, and the text is in the Draft only after a discard', async () => {
    for (const fate of [{ kind: 'discarded', reason: 'pane-gone' }, { kind: 'taken' }] as const) {
      const { composer, deliver } = setup();
      composer.edit('%1', 'ls');
      await composer.send('%1', agent);
      composer.settle('%1', deliver.mock.calls[0][1], fate);
      expect(composer.pending('%1')).toEqual([]);
      expect(composer.draft('%1').text).toBe(fate.kind === 'discarded' ? 'ls' : '');
    }
  });

  it('goes when the upload fails or the user cancels it', async () => {
    const transfer = deferred<string>();
    const { composer } = setup({ upload: () => transfer.promise });
    composer.edit('%1', 'with a file');
    composer.add('%1', 'a', async () => file());
    await tick();
    const sending = composer.send('%1', agent);
    expect(composer.pending('%1')).toHaveLength(1);
    expect(composer.draft('%1').text).toBe('');
    composer.cancel('%1');
    await sending;
    expect(composer.pending('%1')).toEqual([]);
    expect(composer.draft('%1')).toMatchObject({ text: 'with a file', message: 'Send cancelled. Draft kept.' });
  });

  it('is a bubble of no Chat View for a Send from the Terminal View, or for a Pane with no Agent', async () => {
    const { composer, deliver } = setup();
    composer.edit('%1', 'echo hi');
    await composer.send('%1');
    composer.edit('%2', 'echo hi');
    await composer.send('%2', { id: null, agent: null, count: 0, verbs: [] });
    expect(composer.pending('%1').flatMap((one) => bubbleOf(one) ?? [])).toEqual([]);
    expect(composer.pending('%2').flatMap((one) => bubbleOf(one) ?? [])).toEqual([]);
    // The bubble is still the text's one place until the Lane settles it, so a discard hands it back.
    composer.settle('%1', deliver.mock.calls[0][1], { kind: 'discarded', reason: 'pane-gone' });
    expect(composer.draft('%1').text).toBe('echo hi');
  });
});

describe('a Say', () => {
  const membr = { id: 'm-1', agent: 'membr', count: 7, verbs: ['say'] as const };
  const bubble = (composer: ReturnType<typeof setup>['composer']) => composer.pending('%1').flatMap((one) => bubbleOf(one) ?? []);

  it("goes to the Agent's Chat Adapter in place of a paste, with a Request id, and its bubble waits for the Entry with the index the Host gave", async () => {
    const { composer, deliver, say } = setup();
    composer.edit('%1', 'go on');
    await composer.send('%1', membr);
    expect(say.mock.calls.map(([message, request]) => [message, typeof request])).toEqual([[{ conversation: 'm-1', text: 'go on' }, 'string']]);
    expect(deliver).not.toHaveBeenCalled();
    expect(composer.draft('%1')).toMatchObject({ text: '', phase: { kind: 'idle' } });
    expect(bubble(composer)).toMatchObject([{ text: 'go on', sent: false }]);
    say.mock.calls[0]![2]({ kind: 'took', index: 7 });
    expect(bubble(composer)).toMatchObject([{ text: 'go on', sent: true, index: 7 }]);
  });

  it('empties the input at Send, and takes a second Send while the first waits for the Host', async () => {
    const { composer, say } = setup();
    composer.edit('%1', 'go on');
    await composer.send('%1', membr);
    expect(composer.draft('%1').text).toBe('');
    composer.edit('%1', 'and then');
    await composer.send('%1', membr);
    expect(say.mock.calls.map(([message]) => message.text)).toEqual(['go on', 'and then']);
    expect(bubble(composer).map((one) => one.text)).toEqual(['go on', 'and then']);
  });

  it('keeps the text in the bubble, and not in the input, while the Host has not answered', async () => {
    const { composer } = setup();
    composer.edit('%1', 'go on');
    await composer.send('%1', membr);
    expect(composer.draft('%1').text).toBe('');
    expect(bubble(composer)).toMatchObject([{ text: 'go on', sent: false }]);
  });

  it('hands the text back to the input when the Host refuses it', async () => {
    const { composer, say } = setup();
    composer.edit('%1', 'and then');
    await composer.send('%1', membr);
    say.mock.calls[0]![2]({ kind: 'refused', reason: 'The Adapter exited with status 1: boom' });
    expect(bubble(composer)).toEqual([]);
    expect(composer.draft('%1')).toMatchObject({
      text: 'and then', phase: { kind: 'idle' }, message: 'Not sent: The Adapter exited with status 1: boom. The Draft is kept.',
    });
  });

  it('holds the bubble when the Host gave no answer, and Send gives the same Request id again', async () => {
    const { composer, say } = setup();
    composer.edit('%1', 'go on');
    await composer.send('%1', membr);
    const [, request, onEnd] = say.mock.calls[0]!;
    onEnd({ kind: 'in-doubt', reason: 'no answer' });
    expect(composer.pending('%1')).toMatchObject([{ at: 'held', text: 'go on', request }]);
    expect(composer.draft('%1').text).toBe('');
    composer.heldSay('%1', composer.pending('%1')[0]!.id, 'send');
    expect(say.mock.calls.map(([message, id]) => [message.text, id])).toEqual([['go on', request], ['go on', request]]);
    expect(composer.pending('%1')).toMatchObject([{ at: 'pending', took: null }]);
  });

  it('takes a late answer for a held Say: the bubble goes on to wait for its Entry', async () => {
    const { composer, say } = setup();
    composer.edit('%1', 'go on');
    await composer.send('%1', membr);
    const onEnd = say.mock.calls[0]![2];
    onEnd({ kind: 'in-doubt', reason: 'no answer' });
    onEnd({ kind: 'took', index: 9 });
    expect(bubble(composer)).toMatchObject([{ text: 'go on', sent: true, index: 9 }]);
    expect(composer.pending('%1')[0]!.at).toBe('pending');
  });

  it('hands a held Say back to the input, after what was typed since, when the user edits it, and drops it on Discard', async () => {
    const { composer, say } = setup();
    composer.edit('%1', 'go on');
    await composer.send('%1', membr);
    say.mock.calls[0]![2]({ kind: 'in-doubt', reason: 'no answer' });
    composer.edit('%1', 'typed since');
    composer.heldSay('%1', composer.pending('%1')[0]!.id, 'edit');
    expect(composer.pending('%1')).toEqual([]);
    expect(composer.draft('%1').text).toBe('typed since\ngo on');
    await composer.send('%1', membr);
    say.mock.calls[1]![2]({ kind: 'in-doubt', reason: 'no answer' });
    composer.heldSay('%1', composer.pending('%1')[0]!.id, 'discard');
    expect(composer.pending('%1')).toEqual([]);
    expect(composer.draft('%1').text).toBe('');
  });

  it('is not sent when the head names no `say`, as from an old Host: the text is pasted', async () => {
    const { composer, deliver, say } = setup();
    composer.edit('%1', 'hello');
    await composer.send('%1', { ...membr, verbs: [] });
    expect(say).not.toHaveBeenCalled();
    expect(deliver.mock.calls.map(([text]) => text)).toEqual(['hello']);
  });
});
