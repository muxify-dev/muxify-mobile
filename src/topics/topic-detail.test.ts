import dormant from './__fixtures__/topic-dormant.json';
import live from './__fixtures__/topic-live.json';
import type { Card, SessionId, TopicId } from './environment';
import {
  loadingTopic,
  parseTopicDetail,
  seededTopic,
  settledTopic,
  topicSeedFromParam,
  topicSeedParam,
  topicStartingFrom,
  TOPIC_UNASKED,
  type TopicDetail,
} from './topic-detail';

/** An answer with one Session whose Windows hold the Agents given, one Pane each. */
function withAgents(windows: (Record<string, unknown> | null)[][]) {
  return {
    topic: {
      id: 't1',
      label: 'Fix login',
      note: 'Repro with seed 4411',
      tags: ['backend', 'ux'],
      state: 'live',
      sessions: [
        {
          id: '$1',
          name: 'gs/fix-login',
          windows: windows.map((agents, w) => ({
            id: `@${w}`,
            index: w + 1,
            name: `w${w}`,
            panes: agents.map((agent, p) => ({ id: `%${w}${p}`, agent })),
          })),
        },
      ],
    },
  };
}

describe('parsing what `topic show --json` said on the Mac', () => {
  it('keeps a live Topic with its Session, Windows and the Agent mark', () => {
    const topic = parseTopicDetail(live);

    expect(topic).toEqual<TopicDetail>({
      id: 'eb367a1f-687b-43af-9679-e27f28ad7141' as TopicDetail['id'],
      label: 'GS: Try a verification skill in poteto-mode',
      note: null,
      state: 'live',
      agentPanes: ['%155'],
      sessions: [
        {
          id: '$47' as TopicDetail['sessions'][number]['id'],
          name: 'game_server/main/gs-try-a-verification-skill',
          directory: live.topic.sessions[0].directory,
          newWorktreeBaseName: live.topic.sessions[0].base_name,
          windows: [{ id: '@61', index: 1, name: 'zsh', mark: 'done', browserTabs: { kind: 'unknown' } }],
        },
      ],
    });
  });

  it('keeps each Window\'s pushed Tabs, and tells no Tabs from a Host CLI that does not push them', () => {
  const answer = withAgents([[], [], []]);
  const windows = answer.topic.sessions[0].windows as Record<string, unknown>[];
  windows[0].browser_tabs = [{ url: 'https://github.com/', title: 'GitHub', active: true }];
  windows[1].browser_tabs = [];

  expect(parseTopicDetail(answer).sessions[0].windows?.map((window) => window.browserTabs)).toEqual([
    { kind: 'pushed', tabs: [{ url: 'https://github.com/', title: 'GitHub', active: true }] },
    { kind: 'pushed', tabs: [] },
    { kind: 'unknown' },
  ]);
  // A bad key costs its Window's Tabs, and not the Topic.
  windows[2].browser_tabs = 'none';
  expect(parseTopicDetail(answer).sessions[0].windows?.[2].browserTabs).toEqual({ kind: 'unknown' });
});

it('keeps a Dormant Topic, which has no Sessions', () => {
    const topic = parseTopicDetail(dormant);

    expect(topic.state).toBe('dormant');
    expect(topic.sessions).toEqual([]);
  });

  it('keeps the Note and the order of the Windows, and reads nothing of the `tags` the Host still sends', () => {
    const topic = parseTopicDetail(withAgents([[], [], []]));

    expect(topic.note).toBe('Repro with seed 4411');
    expect(topic).not.toHaveProperty('tags');
    expect(topic.sessions[0]?.windows?.map((window) => window.index)).toEqual([1, 2, 3]);
  });

  it('marks each Window with its strongest Agent, as the Mac does', () => {
    const topic = parseTopicDetail(
      withAgents([
        [{ status: 'working' }, { status: 'done', unread: true }],
        [{ status: 'blocked', unread: false }, { status: 'failed', unread: true }],
        [{ status: 'done', unread: false }, { status: 'failed', unread: false }, null],
        [{ status: 'thinking' }, {}],
      ]),
    );

    expect(topic.sessions[0]?.windows?.map((window) => window.mark)).toEqual([
      'done',
      'blocked',
      null,
      null,
    ]);
  });

  it('throws with the path of the first thing that is wrong', () => {
    const answer = withAgents([[]]);
    (answer.topic.sessions[0] as Record<string, unknown>).windows = 'none';

    expect(() => parseTopicDetail(answer)).toThrow('topic.sessions[0].windows: expected an array');
  });
});

describe('what the Attach holds', () => {
  const shown = { kind: 'shown', topic: parseTopicDetail(live) } as const;

  it('keeps the last answer while it reads again', () => {
    expect(loadingTopic(shown)).toEqual({ kind: 'loading', last: shown.topic });
  });

  it('keeps the last answer under a failed read', () => {
    const failed = settledTopic(loadingTopic(shown), { kind: 'failed', error: 'Connection lost' });

    expect(failed).toEqual({ kind: 'failed', error: 'Connection lost', last: shown.topic });
  });

  it('has nothing to show before the first answer', () => {
    expect(settledTopic(TOPIC_UNASKED, { kind: 'failed', error: 'x' })).toEqual({
      kind: 'failed',
      error: 'x',
      last: null,
    });
  });
});

describe('the seed: what the Host Screen already read about a Topic', () => {
  const sid = (id: string) => id as SessionId;
  const card: Extract<Card, { kind: 'topic' }> = {
    kind: 'topic',
    mark: null,
    sessions: [sid('$2'), sid('$9'), sid('$1')],
    topic: {
      id: 't1' as TopicId,
      label: 'Fix login',
      note: 'Repro with seed 4411',
      state: 'live',
    },
  };
  const names = new Map([
    [sid('$1'), { name: 'gs/fix-login', windows: null }],
    [sid('$2'), { name: 'gs/web', windows: null }],
  ]);

  it('has the card’s title, Note, state and Sessions in card order, with no Windows read yet', () => {
    expect(seededTopic(card, names)).toEqual<TopicDetail>({
      id: 't1' as TopicId,
      label: 'Fix login',
      note: 'Repro with seed 4411',
      state: 'live',
      agentPanes: [],
      sessions: [
        { id: sid('$2'), name: 'gs/web', windows: null },
        { id: sid('$1'), name: 'gs/fix-login', windows: null },
      ],
    });
  });

  it('goes through a route param and back unchanged', () => {
    const seed = seededTopic(card, names);
    expect(topicSeedFromParam(topicSeedParam(seed))).toEqual(seed);
  });

  it('is no seed for a param that is missing or does not decode', () => {
    expect(topicSeedFromParam(undefined)).toBeNull();
    expect(topicSeedFromParam('not json')).toBeNull();
    expect(topicSeedFromParam(JSON.stringify({ label: 3 }))).toBeNull();
  });

  it('starts the screen with the seed on it while the read is in flight', () => {
    const seed = seededTopic(card, names);
    expect(topicStartingFrom(seed)).toEqual({ kind: 'loading', last: seed });
    expect(topicStartingFrom(null)).toEqual(TOPIC_UNASKED);
  });

  it('gives way to the read, and stays under a failed one', () => {
    const seed = seededTopic(card, names);
    const read = parseTopicDetail(live);

    expect(settledTopic(topicStartingFrom(seed), { kind: 'shown', topic: read })).toEqual({
      kind: 'shown',
      topic: read,
    });
    expect(settledTopic(topicStartingFrom(seed), { kind: 'failed', error: 'x' })).toEqual({
      kind: 'failed',
      error: 'x',
      last: seed,
    });
  });
});

it('prefers direct Window marks and uses Pane Agents only when mark is absent', () => {
  const input = JSON.parse(JSON.stringify(live));
  const window = input.topic.sessions[0].windows[0];
  expect(parseTopicDetail(input).sessions[0].windows?.[0].mark).toBe('done');
  for (const [mark, expected] of [['working', 'working'], ['future-mark', null], [null, null]]) {
    window.mark = mark;
    expect(parseTopicDetail(input).sessions[0].windows?.[0].mark).toBe(expected);
  }
});

it('keeps Window seeds through the form route', () => {
  const seed = parseTopicDetail(live);
  expect(topicSeedFromParam(topicSeedParam(seed))).toEqual(seed);
});
