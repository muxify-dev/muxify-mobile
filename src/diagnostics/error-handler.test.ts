import { installErrorHandlers, type ErrorRuntime, type NativeException } from './error-handler';

const report: NativeException = { message: 'render failed', isFatal: true, componentStack: 'at Header',
  stack: [{ methodName: 'render', file: 'index.js', lineNumber: 12, column: 4 }] };

type Handler = ReturnType<ErrorRuntime['ErrorUtils']['getGlobalHandler']>;

function runtime() {
  let native: ((report: NativeException) => void) | undefined;
  const original = jest.fn<void, [unknown, boolean | undefined]>();
  let handler: Handler = original;
  const engine: ErrorRuntime = {
    RN$registerExceptionListener: (next) => { native = next; },
    ErrorUtils: { getGlobalHandler: () => handler, setGlobalHandler: (next: Handler) => { handler = next; } },
  };
  Object.defineProperty(engine, 'RN$handleException', { value: () => true, writable: false });
  return { engine, original, native: (value: NativeException) => native!(value), throwJs: (error: unknown, fatal: boolean) => handler(error, fatal) };
}

it('records native errors without replacing the read-only runtime handler', () => {
  const source = runtime();
  const record = jest.fn();
  expect(() => installErrorHandlers(source.engine, record)).not.toThrow();
  source.native(report);
  expect(record).toHaveBeenCalledWith(expect.objectContaining({ message: 'render failed',
    stack: 'render (index.js:12:4)', componentStack: 'at Header' }), true);
});

it('records JavaScript pipeline errors and hands them to the handler that was there', () => {
  const source = runtime();
  const record = jest.fn();
  installErrorHandlers(source.engine, record);
  const error = new Error('render failed');
  source.throwJs(error, true);
  expect(record).toHaveBeenCalledTimes(1);
  expect(record).toHaveBeenCalledWith(error, true);
  expect(source.original).toHaveBeenCalledWith(error, true);
});

it('does not collect nonfatal errors or prevent the original error handling', () => {
  const source = runtime();
  const record = jest.fn(() => { throw new Error('disk full'); });
  installErrorHandlers(source.engine, record);
  source.native({ ...report, isFatal: false });
  source.throwJs(new Error('warning'), false);
  expect(record).not.toHaveBeenCalled();
  expect(source.original).toHaveBeenCalledTimes(1);
  const fatal = { ...report, preventDefault: jest.fn() };
  expect(() => source.native(fatal)).not.toThrow();
  const error = new Error('fatal');
  expect(() => source.throwJs(error, true)).not.toThrow();
  expect(source.original).toHaveBeenLastCalledWith(error, true);
  expect(fatal.preventDefault).not.toHaveBeenCalled();
});
