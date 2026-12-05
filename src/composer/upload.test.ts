import { createTestClock } from '@/lib/test-clock';

import type { AttachmentFile } from './types';
import { createUploader } from './upload';

it('writes the same folder on the Host each time it uploads one attachment', async () => {
  const commands: string[] = [];
  const upload = createUploader((command) => {
    commands.push(command);
    return Promise.reject(new Error('the Connection broke'));
  });
  const file: AttachmentFile = {
    id: 'attachment-1',
    uri: 'file:///image.png',
    name: 'image.png',
    size: 3,
    image: true,
    open: () => ({ readBytes: () => new Uint8Array(), close: () => {} }),
    dispose: () => {},
  };

  await expect(upload(file, new AbortController().signal, () => {})).rejects.toThrow('the Connection broke');
  await expect(upload(file, new AbortController().signal, () => {})).rejects.toThrow('the Connection broke');

  expect(commands[0]).toContain('.cache/muxify/attachments/attachment-1"');
  expect(commands[1]).toBe(commands[0]);
});

it('gives up on a Host that sends nothing for 30 seconds, and keeps the draft', async () => {
  const clock = createTestClock();
  const upload = createUploader(async () => ({ write: () => {}, sendEof: () => {}, close: async () => {} }), clock);
  const file: AttachmentFile = {
    id: 'attachment-1',
    uri: 'file:///image.png',
    name: 'image.png',
    size: 3,
    image: true,
    open: () => ({ readBytes: () => new Uint8Array(), close: () => {} }),
    dispose: () => {},
  };
  let outcome: unknown = 'waiting';
  upload(file, new AbortController().signal, () => {}).catch((error: Error) => { outcome = error.message; });
  await new Promise((resolve) => setImmediate(resolve));

  clock.advance(29_999);
  await new Promise((resolve) => setImmediate(resolve));
  expect(outcome).toBe('waiting');

  clock.advance(1);
  await new Promise((resolve) => setImmediate(resolve));
  expect(outcome).toBe('Upload timed out. Draft kept.');
});
