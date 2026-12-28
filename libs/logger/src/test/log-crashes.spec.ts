import { SpanStatusCode, trace } from '@opentelemetry/api';
import type { MockInstance } from 'vitest';
import { logCrashes } from '../lib/log-crashes';
import { PinoLogger } from '../lib/pino-logger';

describe('logCrashes', () => {
  let lines: string[];
  let onProcess: MockInstance<typeof process.on>;
  let onStdout: MockInstance<typeof process.stdout.on>;
  let exit: MockInstance<typeof process.exit>;
  let finishBeforeExit: () => void;

  beforeEach(() => {
    lines = [];
    onProcess = vi.spyOn(process, 'on').mockReturnThis();
    onStdout = vi.spyOn(process.stdout, 'on').mockReturnThis();
    exit = vi.spyOn(process, 'exit').mockReturnValue(undefined as never);
    logCrashes(
      new PinoLogger({ write: (line) => lines.push(line) }),
      () => new Promise((resolve) => (finishBeforeExit = resolve)),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should log an unhandled error, then stop the process with code 1 once the last work is done', async () => {
    const error = new Error('connect ECONNREFUSED 127.0.0.1:5432');
    const [[event, handle]] = onProcess.mock.calls;

    expect(event).toBe('uncaughtException');
    handle(error);

    expect(JSON.parse(lines[0])).toMatchObject({
      level: 'fatal',
      msg: 'Stopping because of an unhandled error',
      err: { message: error.message, stack: error.stack },
    });
    expect(exit).not.toHaveBeenCalled();

    finishBeforeExit();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledExactlyOnceWith(1));
  });

  it('should end the span of the request that crashed the app as failed', () => {
    const span = trace.wrapSpanContext({ traceId: '1'.repeat(32), spanId: '2'.repeat(16), traceFlags: 1 });
    vi.spyOn(span, 'isRecording').mockReturnValue(true);
    const setStatus = vi.spyOn(span, 'setStatus');
    const end = vi.spyOn(span, 'end');
    vi.spyOn(trace, 'getActiveSpan').mockReturnValue(span);
    const [[, handle]] = onProcess.mock.calls;

    handle(new Error('no change left'));

    expect(setStatus).toHaveBeenCalledExactlyOnceWith({ code: SpanStatusCode.ERROR });
    expect(end).toHaveBeenCalledExactlyOnceWith();
  });

  it('should log a text that is thrown instead of an error as err too', () => {
    const [[, handle]] = onProcess.mock.calls;

    handle('no change left');

    expect(lines.map((line) => JSON.parse(line))).toMatchObject([
      {
        level: 'fatal',
        context: 'logCrashes',
        msg: 'Stopping because of an unhandled error',
        err: { stack: 'no change left' },
      },
    ]);
  });

  it('should print an error of stdout to stderr, then stop the process with code 1', () => {
    const error = new Error('ENOSPC: no space left on device, write');
    const print = vi.spyOn(console, 'error').mockReturnValue();
    const [[event, handle]] = onStdout.mock.calls;

    expect(event).toBe('error');
    handle(error);

    expect(exit).toHaveBeenCalledWith(1);
    expect(print).toHaveBeenCalledWith(error);
  });
});
