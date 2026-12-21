import { fakeHostServer, inDoubt, refused, type SentWrite } from '@/test-support/fake-host-server';
import { driveAsk } from '@/test-support/run-ask';
import type { Host } from '@/storage/records';

import type { TopicId } from './environment';
import { saveTopicEdit } from './save-topic-edit';
import {
  changes,
  fieldsFromParam,
  fieldsParam,
  typedFields,
  type TopicChange,
  type TopicFields,
} from './topic-edit';

jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({}) }));

jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));

const HOST: Host = { id: 'h1', displayName: 'Mac', address: '10.0.0.1', port: 22, identityId: 'i1' };

const ON_HOST: TopicFields = {
  title: 'Fix login',
  note: 'at step 3',
};

/** A Host that records each change it is sent, and refuses the fields in `refuse`. */
function host(refuse: TopicChange['field'][] = [], doubt: TopicChange['field'][] = []) {
  const server = fakeHostServer();
  server.answer = (payload) => {
    const command = (payload.environment as SentWrite).command;
    const field = 'rename' in command ? 'title' : 'note';
    if (refuse.includes(field)) throw refused(`no ${field}`);
    if (doubt.includes(field)) throw inDoubt('The Request changed the records and did not finish.');
    return { changed: {} };
  };
  return server;
}

const fieldsOf = (server: ReturnType<typeof host>) => server.writes().map(({ command }) => ('rename' in command ? 'title' : 'note'));

async function save(server: ReturnType<typeof host>, saved: TopicFields, wanted: TopicFields) {
  let now = saved;
  const outcome = await driveAsk(saveTopicEdit('t1' as TopicId, saved, wanted, (next) => { now = next; }), HOST, { connections: server });
  return { ...outcome, now: () => now };
}

describe('Save on the Edit sheet', () => {
  it('sends only the fields that changed', async () => {
    const on = host();

    const { end, now } = await save(on, ON_HOST, { ...ON_HOST, note: 'at step 4' });

    expect(fieldsOf(on)).toEqual(['note']);
    expect(on.writes()[0]!.command).toEqual({ note: { text: 'at step 4' } });
    expect(now()).toEqual({ ...ON_HOST, note: 'at step 4' });
    expect(end).toEqual({ kind: 'done' });
  });

  it('sends nothing when nothing changed', async () => {
    const on = host();

    await save(on, ON_HOST, { ...ON_HOST });

    expect(on.writes()).toEqual([]);
  });

  it('sends each changed field, once, in field order', async () => {
    const on = host();

    await save(on, ON_HOST, { title: 'Fix logout', note: null });

    expect(fieldsOf(on)).toEqual(['title', 'note']);
  });

  it('puts a refusal under its field, and a second Save sends only what still differs', async () => {
    const wanted: TopicFields = { title: 'Fix logout', note: 'at step 4' };
    const first = host(['note']);

    const partial = await save(first, ON_HOST, wanted);

    expect(fieldsOf(first)).toEqual(['title', 'note']);
    expect(partial.end).toMatchObject({ kind: 'refused', fields: { note: expect.stringContaining('no note') } });
    expect(partial.now()).toEqual({ ...wanted, note: ON_HOST.note });

    const second = host();
    const retry = await save(second, partial.now(), wanted);

    expect(fieldsOf(second)).toEqual(['note']);
    expect(retry.end).toEqual({ kind: 'done' });
    expect(retry.now()).toEqual(wanted);
  });

  it('stops at a write that the Host has in doubt, and says so', async () => {
    const on = host([], ['title']);

    const outcome = await save(on, ON_HOST, { ...ON_HOST, title: 'Fix logout', note: 'new' });

    expect(fieldsOf(on)).toEqual(['title']);
    expect(outcome.end).toMatchObject({ kind: 'unknown' });
    expect(outcome.now()).toEqual(ON_HOST);
  });
});

describe('what the user typed', () => {
  it('trims the title and the Note, and an empty Note is no Note', () => {
    expect(typedFields('  Fix login ', '   ')).toEqual({
      title: 'Fix login',
      note: null,
    });
    expect(typedFields('Fix login', ' at step 3 ')).toMatchObject({
      note: 'at step 3',
    });
  });

  it('is no change when it matches the Host', () => {
    expect(changes(ON_HOST, typedFields(' Fix login', 'at step 3 '))).toEqual([]);
  });
});

describe('the Topic route param of the Edit sheet', () => {
  it('gives back the fields', () => {
    expect(fieldsFromParam(fieldsParam(ON_HOST))).toEqual(ON_HOST);
    expect(fieldsFromParam(fieldsParam({ ...ON_HOST, note: null }))).toEqual({
      ...ON_HOST,
      note: null,
    });
  });

  it.each([
    undefined,
    'not json',
    'null',
    '{"title":1,"note":null}',
    '{"title":"a","note":3}',
  ])('gives null for %p', (param) => {
    expect(fieldsFromParam(param)).toBeNull();
  });
});
