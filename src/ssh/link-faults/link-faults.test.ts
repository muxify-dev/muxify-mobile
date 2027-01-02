import { createTestClock } from '@/lib/test-clock';
import type { Host } from '@/storage/records';
import type { ControlChannelEvents } from '@/tmux/transport';

import type { Dialed } from '../host-connections';
import type { ServerChannelEvents } from '../host-server-channel';
import { catalogue, defaults, type LinkFaultId } from './catalogue';
import { createLinkFaults } from './link-faults';
import { withLinkFaults } from './with-link-faults';

const encode = (text: string) => new TextEncoder().encode(text);
const host: Host = { id: 'one', displayName: 'Dev', address: 'localhost', port: 22, identityId: 'me' };
const ok = { stdout: 'yes', stderr: '', exitCode: 0 };
function fixture() {
  const clock = createTestClock();
  const faults = createLinkFaults(clock);
  const drop = jest.fn();
  const forward = { localPort: 1234, close: jest.fn(async () => {}) };
  const disconnect = jest.fn(async () => {});
  const write = jest.fn();
  let wire: ServerChannelEvents;
  let tty: ControlChannelEvents;
  const raw: Dialed = {
    fingerprint: 'SHA256:real', verdict: { kind: 'known' }, isConnected: () => true, disconnect,
    transport: {
      exec: async () => ok,
      openTerminal: () => Promise.reject(new Error('not in this test')),
      openControl: async (_, events) => { tty = events; return { write, isOpen: () => true, close: async () => {} }; },
    },
    openForward: async () => forward,
    openServerChannel: async (_, events) => { wire = events; return { write, close: async () => {} }; },
  };
  const dial = withLinkFaults(async () => raw, faults, clock);
  const open = () => dial(host, drop);
  const events = { onData: jest.fn(), onStderr: jest.fn(), onClosed: jest.fn() };
  const send = (text: string) => wire.onData(encode(text).buffer);
  const answer = (id: number, kind = 'end') => send(JSON.stringify({ id, kind, [kind]: {} }) + '\n');
  async function server() {
    const link = await open();
    const channel = await link.openServerChannel!('serve', events);
    return (id: number, request: object) => channel.write(encode(JSON.stringify({ id, kind: 'request', request }) + '\n'));
  }
  return { clock, faults, drop, forward, disconnect, open, events, write, send, answer, server, wire: () => wire, tty: () => tty };
}

it('lists 21 distinct problems, each with a default deadline', () => {
  expect(new Set(catalogue.map(row => row.id)).size).toBe(21);
  for (const row of catalogue) expect(defaults(row.id).endsAfterMs).toBe(120000);
});

it('passes bytes and calls through unchanged without a Test', async () => {
  const { open, events, write, clock, faults, wire } = fixture();
  const link = await open();
  expect(await link.transport.exec('ls')).toBe(ok);
  const bytes = encode('a\n🌍\n');
  const channel = await link.openServerChannel!('s',events);
  channel.write(bytes);
  expect(write.mock.calls[0][0]).toBe(bytes);
  wire().onData(bytes.buffer);
  expect(events.onData.mock.calls[0][0]).toBe(bytes.buffer);
  expect(faults.tests()).toEqual([]);
  expect(clock.pending()).toBe(0);
});

it('does not delay a different Host and releases pending work on reset', async () => {
  const { open, faults, clock } = fixture();
  faults.start('connection.slow', { host: 'two' });
  const link = await open();
  faults.start('connection.slow');
  const done = jest.fn();
  const waiting = link.transport.exec('ls').then(done);
  await Promise.resolve();
  clock.advance(2999);
  expect(done).not.toHaveBeenCalled();
  faults.resetAll();
  await waiting;
  expect(done).toHaveBeenCalledWith(ok);
  expect(clock.pending()).toBe(0);
});

it('ends each channel and tunnel once and restores the link after ten seconds', async () => {
  const { open, faults, drop, forward, events, clock, disconnect } = fixture();
  const link = await open();
  await link.transport.openControl('tmux', events);
  await link.openServerChannel!('serve', events);
  const ended = jest.fn();
  await link.openForward!('web', 80, ended);
  faults.start('connection.drops');
  expect(events.onClosed).toHaveBeenCalledTimes(2);
  expect(ended).toHaveBeenCalledTimes(1);
  expect(forward.close).toHaveBeenCalledTimes(1);
  expect(drop).toHaveBeenCalledTimes(1);
  expect(disconnect).toHaveBeenCalledTimes(1);
  clock.advance(9999);
  await expect(open()).rejects.toMatchObject({ code: 'CONNECT', message: 'Connection refused (os error 61)' });
  clock.advance(1);
  expect((await open()).isConnected()).toBe(true);
});

it('alternates five seconds down and five up until stopped', async () => {
  const { open, faults, drop, clock } = fixture();
  faults.start('connection.flaps');
  await expect(open()).rejects.toMatchObject({ code: 'CONNECT' });
  clock.advance(5000);
  await open();
  clock.advance(5000);
  expect(drop).toHaveBeenCalledTimes(1);
  faults.stop('connection.flaps');
  await open();
  clock.advance(20000);
  expect(drop).toHaveBeenCalledTimes(1);
});

it('reports the measured handshake timeout and refused sign-in', async () => {
  const { open, faults, clock, drop } = fixture();
  await open();
  faults.start('connection.no-answer');
  expect(drop).toHaveBeenCalledTimes(1);
  const timeout = expect(open()).rejects.toMatchObject({ code: 'TIMEOUT', message: 'connection attempt exceeded 30000 ms' });
  clock.advance(30000);
  await timeout;
  faults.resetAll();
  faults.start('connection.sign-in-refused');
  await expect(open()).rejects.toMatchObject({ code: 'AUTH_FAILED' });
});

it('changes only the comparison of the Host key', async () => {
  const { open, faults } = fixture();
  const first = await open();
  faults.start('connection.key-changed');
  expect(first.isConnected()).toBe(false);
  expect(await open()).toMatchObject({ fingerprint: 'SHA256:real', verdict: { kind: 'changed' } });
});

it('drops a silent link after 15 seconds without a write', async () => {
  const { open, events, faults, clock, drop } = fixture();
  const channel = await (await open()).transport.openControl('tmux', events);
  faults.start('connection.silent');
  clock.advance(14000);
  channel.write(encode('ping'));
  clock.advance(14999);
  expect(drop).not.toHaveBeenCalled();
  clock.advance(1);
  expect(drop).toHaveBeenCalledTimes(1);
});

it('delays the control open, then holds output until stopped', async () => {
  const { open, events, tty, faults, clock } = fixture();
  const link = await open();
  faults.start('terminal.slow');
  const opened = link.transport.openControl('tmux', events);
  clock.advance(2999);
  expect(tty()).toBeUndefined();
  clock.advance(1);
  await opened;
  faults.start('terminal.stops');
  const bytes = encode('hello').buffer;
  tty().onData(bytes);
  expect(events.onData).not.toHaveBeenCalled();
  faults.stop('terminal.stops');
  expect(events.onData.mock.calls[0][0]).toBe(bytes);
});

it.each(['web.cannot-connect','web.lost'] as const)('%s closes only the tunnels', async id => {
  const { open, faults, drop } = fixture();
  const link = await open();
  const ended = jest.fn();
  await link.openForward!('web',80,ended);
  faults.start(id);
  expect(ended).toHaveBeenCalledTimes(1);
  await expect(link.openForward!('web',80,ended)).rejects.toMatchObject({ code: 'CONNECT' });
  expect(drop).not.toHaveBeenCalled();
});

it.each<[LinkFaultId, object]>([
  ['home.slow', { subscribe: { snapshot: {} } }],
  ['go-to.slow', { go_to: {} }],
  ['go-to.slow', { session_paths: {} }],
  ['chat.slow', { subscribe: { conversation: {} } }],
  ['chat.slow', { conversation_entries: {} }],
  ['upload.slow', { upload: {} }],
])('%s holds only matching answers for the selected time', async (id, payload) => {
  const { server, answer, faults, events, clock } = fixture();
  const request = await server();
  faults.start(id);
  request(1,payload);
  request(2,{ ping: {} });
  answer(1);
  answer(2);
  clock.advance(2999);
  expect(events.onData).toHaveBeenCalledTimes(1);
  clock.advance(1);
  expect(events.onData).toHaveBeenCalledTimes(2);
});

it.each(['chat.stops','home.stops'] as const)('%s holds complete pushes of an existing subscription in order', async id => {
  const { server, answer, faults, events, send } = fixture();
  const request = await server();
  request(1,{ subscribe: id === 'chat.stops' ? { conversation: {} } : { snapshot: {} } });
  answer(1,'item');
  faults.start(id);
  const one = '{"id":1,"kind":"item","item":"🌍"}\n';
  const two = '{"id":1,"kind":"item","item":2}\n';
  send(one.slice(0,8));
  send(one.slice(8)+two);
  expect(events.onData).toHaveBeenCalledTimes(1);
  faults.resetAll();
  expect(events.onData.mock.calls.slice(1).map(([v]) => Buffer.from(v).toString())).toEqual([one,two]);
});

it('holds chat pushes for 25 seconds after a lost Say and leaves Home alone', async () => {
  const { server, answer, faults, events, clock } = fixture();
  const request = await server();
  request(1,{ subscribe: { conversation: {} } });
  answer(1,'item');
  faults.start('chat.answer-lost');
  request(2,{ say: {} });
  answer(1,'item');
  answer(2);
  request(3,{ subscribe: { snapshot: {} } });
  answer(3,'item');
  clock.advance(24999);
  expect(events.onData).toHaveBeenCalledTimes(2);
  clock.advance(1);
  expect(events.onData).toHaveBeenCalledTimes(3);
  expect(faults.tests()).toHaveLength(0);
});

it('loses one environment answer but leaves Browser Tab edits alone', async () => {
  const { server, answer, faults, events } = fixture();
  const request = await server();
  faults.start('home.answer-lost');
  for (const [id,command] of ['edit_tabs','pin','pin'].entries()) {
    request(id,{ environment: { command: { [command]: {} } } });
    answer(id);
  }
  expect(events.onData).toHaveBeenCalledTimes(2);
});

it('gives hold priority over a missing Go to reply', async () => {
  const { server, answer, faults, events } = fixture();
  const request = await server();
  faults.start('connection.silent');
  faults.start('go-to.no-answer');
  request(1,{ go_to: {} });
  answer(1);
  faults.stop('connection.silent');
  expect(events.onData).toHaveBeenCalledTimes(1);
  request(2,{ session_paths: {} });
  answer(2);
  expect(events.onData).toHaveBeenCalledTimes(1);
});

it('drops only the later upload answers, or the sole answer of a small file', async () => {
  const { server, answer, faults, events } = fixture();
  const request = await server();
  faults.start('upload.stops');
  for (const [id,offset,last] of [[1,0,false],[2,50,true],[3,0,true]]) {
    request(Number(id),{ upload: { offset, last } });
    answer(Number(id));
  }
  expect(events.onData).toHaveBeenCalledTimes(1);
});

it('ends a pending dial delay on reset and never connects during a stronger fault', async () => {
  const { open, faults, clock } = fixture();
  faults.start('connection.slow');
  const pending = open();
  faults.start('connection.drops');
  clock.advance(3000);
  await expect(pending).rejects.toMatchObject({ code: 'CONNECT' });
  faults.resetAll();
  faults.start('connection.no-answer');
  const blocked = open();
  faults.resetAll();
  expect((await blocked).isConnected()).toBe(true);
});

it('keeps the original chunks when a test starts halfway through a line', async () => {
  const { server, send, faults, events } = fixture();
  const request = await server();
  request(1,{ go_to: {} });
  const a = '{"id":1,';
  const b = '"kind":"end","end":{}}\n';
  send(a);
  faults.start('go-to.no-answer');
  send(b);
  expect(events.onData.mock.calls.map(([v]) => Buffer.from(v).toString())).toEqual([a,b]);
  expect(faults.tests()).toHaveLength(1);
});

it('delays a tunnel open but never intercepts an open page', async () => {
  const { open, faults, clock } = fixture();
  const link = await open();
  faults.start('connection.slow');
  const forwarded = jest.fn();
  const result = link.openForward!('web',80,jest.fn()).then(forwarded);
  clock.advance(2999);
  expect(forwarded).not.toHaveBeenCalled();
  clock.advance(1);
  await result;
  expect(forwarded).toHaveBeenCalledTimes(1);
});

it('passes the native close status exactly once after a requested close', async () => {
  const { open, events, tty } = fixture();
  const channel = await (await open()).transport.openControl('tmux', events);
  await channel.close();
  tty().onClosed(17);
  expect(events.onClosed.mock.calls).toEqual([[17]]);
});
