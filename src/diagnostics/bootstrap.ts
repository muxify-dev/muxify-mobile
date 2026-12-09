import { AppState } from 'react-native';
import { deviceLog, deviceLogs } from './device-log';
import { installErrorHandlers, type ErrorRuntime } from './error-handler';
import { startStallWatch } from './stall-watch';

const runtime = globalThis as typeof globalThis & ErrorRuntime & { muxifyDiagnosticsStarted?: boolean };
if (!runtime.muxifyDiagnosticsStarted) {
  runtime.muxifyDiagnosticsStarted = true;
  installErrorHandlers(runtime, (error, fatal) => deviceLogs().recordError(error, fatal));
  deviceLog().record('app', 'Launch started');
  AppState.addEventListener('change', (state) => deviceLog().record('app', `State ${state}`));
  startStallWatch();
}
