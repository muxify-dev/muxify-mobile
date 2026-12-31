import type { ErrorUtils } from 'react-native';

export interface NativeException {
  message: string;
  name?: string | null;
  componentStack?: string | null;
  stack: readonly { methodName: string; file?: string | null; lineNumber?: number | null; column?: number | null }[];
  isFatal: boolean;
}
export interface ErrorRuntime {
  RN$registerExceptionListener?: (listener: (error: NativeException) => void) => void;
  ErrorUtils: Pick<ErrorUtils, 'getGlobalHandler' | 'setGlobalHandler'>;
}

export function installErrorHandlers(runtime: ErrorRuntime, record: (error: unknown, fatal: boolean) => void) {
  const keep = (error: unknown) => {
    try {
      record(error, true);
    } catch { /* Reporting must not replace the original failure. */ }
  };
  runtime.RN$registerExceptionListener?.((report) => {
    if (!report.isFatal) return;
    const error = new Error(report.message);
    error.name = report.name ?? 'Error';
    error.stack = report.stack.map((frame) => `${frame.methodName} (${frame.file ?? 'unknown'}:${frame.lineNumber ?? '?'}:${frame.column ?? '?'})`).join('\n');
    Object.assign(error, { componentStack: report.componentStack });
    keep(error);
  });
  // React Native can use its JavaScript pipeline even when the native listener exists. Its global handler is the
  // public way into that pipeline: this one records, then hands the error on.
  const next = runtime.ErrorUtils.getGlobalHandler();
  runtime.ErrorUtils.setGlobalHandler((error, isFatal) => {
    if (isFatal) keep(error);
    next(error, isFatal);
  });
}
