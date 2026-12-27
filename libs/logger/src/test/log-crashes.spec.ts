import type { MockInstance } from 'vitest';
import { logCrashes } from '../lib/log-crashes';
import { PinoLogger } from '../lib/pino-logger';

describe('logCrashes', () => {
  let lines: string[];
  let onProcess: MockInstance<typeof process.on>;
  let onStdout: MockInstance<typeof process.stdout.on>;
  let exit: MockInstance<typeof process.exit>;

  beforeEach(() => {
    lines = [];
    onProcess = vi.spyOn(process, 'on').mockReturnThis();
    onStdout = vi.spyOn(process.stdout, 'on').mockReturnThis();
    exit = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('stopped');
    });
    logCrashes(new PinoLogger({ write: (line) => lines.push(line) }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should log an unhandled error, then stop the process with code 1', () => {
    const error = new Error('connect ECONNREFUSED 127.0.0.1:5432');
    const [[event, handle]] = onProcess.mock.calls;

    expect(event).toBe('uncaughtException');
    expect(() => handle(error)).toThrow('stopped');
    expect(exit).toHaveBeenCalledWith(1);
    expect(JSON.parse(lines[0])).toMatchObject({
      level: 'fatal',
      msg: 'Stopping because of an unhandled error',
      err: { message: error.message, stack: error.stack },
    });
  });

  it('should log a text that is thrown instead of an error as err too', () => {
    const [[, handle]] = onProcess.mock.calls;

    expect(() => handle('no change left')).toThrow('stopped');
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
    expect(() => handle(error)).toThrow('stopped');
    expect(exit).toHaveBeenCalledWith(1);
    expect(print).toHaveBeenCalledWith(error);
  });
});
