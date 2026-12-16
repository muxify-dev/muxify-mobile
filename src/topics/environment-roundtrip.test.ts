import { snapshotPush } from '@/test-support/fake-host-server';

import { encodeEnvironment, parseEnvironment } from './environment';

describe('a parsed snapshot saved as JSON', () => {
  it('reads back unchanged', () => {
    const wire = snapshotPush({
      topics: [
        { id: 't1', label: 'One', state: 'live', benched: false, mark: 'working' },
        { id: 't2', label: 'Two', benched: true },
      ],
      sessions: [{ id: '$1', name: 'work', topic: 't1' }, { id: '$2', name: 'loose' }],
    }) as Record<string, any>;
    const window = wire.sessions[0].windows[0];
    window.browser_tabs = [{ url: 'http://localhost:3000', title: 'App', active: true }];
    window.agents = [{ pane: '%1', kind: 'claude', phase: 'running', conversation: 'c1', since: 1763100000 }];
    wire.pinned = [
      { kind: 'dormant_session', id: 'b1', name: 'old' },
      { kind: 'session', mark: 'done', sessions: ['$2'] },
      { kind: 'from-the-future', mark: null, sessions: [] },
    ];
    const snapshot = parseEnvironment(wire);
    expect(parseEnvironment(JSON.parse(JSON.stringify(encodeEnvironment(snapshot))))).toEqual(snapshot);
  });

  it('reads back unchanged from a Host that sends no sidebar, Windows or tab keys', () => {
    const wire = snapshotPush({ sessions: [{ id: '$1', name: 'work' }] }) as Record<string, any>;
    delete wire.sidebar;
    delete wire.sessions[0].windows;
    const snapshot = parseEnvironment(wire);
    expect(parseEnvironment(JSON.parse(JSON.stringify(encodeEnvironment(snapshot))))).toEqual(snapshot);
  });
});
