import { launchTitle, openSavedLog, type SavedLogs } from './saved-logs';

const launch = (id: string, startedAt: number) => ({ id, startedAt, app: 'Muxify 1.0', device: 'iPhone', text: `log of ${id}` });

const logs: SavedLogs = {
  launches: [launch('3-c', 3), launch('2-b', 2), launch('1-a', 1)],
  current: '3-c',
  previous: '2-b',
  unavailable: false,
  native: { available: true, reports: [{ id: '1700000000000-x', text: 'hang report' }] },
};

describe('saved logs', () => {
  it('names the current and previous launches, and an older one by its time', () => {
    expect(logs.launches.map((each) => launchTitle(each, logs))).toEqual([
      'Current launch',
      'Previous launch',
      `Launch ${new Date(1).toLocaleString()}`,
    ]);
  });

  it('opens the Log of a launch or of an iOS report by its id, for the detail page', () => {
    expect(openSavedLog(logs, 'app', '2-b')).toEqual({ title: 'Previous launch', text: 'log of 2-b', source: 'app' });
    expect(openSavedLog(logs, 'ios', '1700000000000-x')).toEqual({
      title: `iOS report ${new Date(1700000000000).toLocaleString()}`,
      text: 'hang report',
      source: 'ios',
    });
  });

  it('opens nothing when the Log is gone', () => {
    expect(openSavedLog(logs, 'app', '9-z')).toBeNull();
    expect(openSavedLog(logs, 'ios', '2-b')).toBeNull();
  });
});
