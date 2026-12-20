import { currentLaunchId, deviceLog, describeApp, describeDevice, deviceLogs } from '@/diagnostics/device-log';
import { nativeReports, type NativeReport } from '@/diagnostics/native-reports';

type Launch = ReturnType<ReturnType<typeof deviceLogs>['launches']>[number];

/** What Settings › Logs lists: the saved launches and the iOS reports, as they are now. */
export interface SavedLogs {
  launches: Launch[];
  current: string;
  previous: string | undefined;
  /** The saved files could not be read, so the current launch is the memory Log only. */
  unavailable: boolean;
  native: ReturnType<typeof nativeReports>;
}

/** Where a Log on the Logs page comes from: a launch of the app, or an iOS report. */
export type LogSource = 'app' | 'ios';

/** One Log as its detail page shows it. */
export interface OpenedLog {
  title: string;
  text: string;
  source: LogSource;
}

/**
 * Reads the saved launches and the iOS reports. When the saved files are not
 * available, the current launch is the memory Log, with a head that says so.
 */
export function readSavedLogs(): SavedLogs {
  const archive = deviceLogs();
  const launches = archive.launches();
  const current = currentLaunchId();
  if (archive.unavailable()) {
    const memory = { id: current, startedAt: Number(current.split('-')[0]), app: describeApp(), device: describeDevice(),
      text: `App: ${describeApp()}\nDevice: ${describeDevice()}\nSaved logs unavailable. This is the current memory log.\n\n${deviceLog().render()}` };
    const at = launches.findIndex((launch) => launch.id === current);
    if (at === -1) launches.unshift(memory);
    else launches[at] = memory;
  }
  const previous = launches.find((launch) => launch.id !== current)?.id;
  return { launches, current, previous, unavailable: archive.unavailable(), native: nativeReports() };
}

/** "Current launch", "Previous launch", or the time an older launch started. */
export function launchTitle(launch: Launch, logs: Pick<SavedLogs, 'current' | 'previous'>): string {
  if (launch.id === logs.current) return 'Current launch';
  if (launch.id === logs.previous) return 'Previous launch';
  return `Launch ${new Date(launch.startedAt).toLocaleString()}`;
}

export function reportTitle(report: NativeReport): string {
  return `iOS report ${new Date(Number(report.id.split('-')[0])).toLocaleString()}`;
}

/** The Log that the detail page of `source` and `id` shows, or null when it is gone. */
export function openSavedLog(logs: SavedLogs, source: LogSource, id: string): OpenedLog | null {
  if (source === 'app') {
    const launch = logs.launches.find((each) => each.id === id);
    return launch ? { title: launchTitle(launch, logs), text: launch.text, source } : null;
  }
  const report = logs.native.reports.find((each) => each.id === id);
  return report ? { title: reportTitle(report), text: report.text, source } : null;
}
