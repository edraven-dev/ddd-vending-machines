import type { LogLevel } from '@nestjs/common';
import { INVALID_SPAN_CONTEXT, trace } from '@opentelemetry/api';
import { hostname } from 'node:os';
import { stripVTControlCharacters } from 'node:util';
import { PinoLogger } from '../lib/pino-logger';

describe('PinoLogger', () => {
  const levels: LogLevel[] = ['verbose', 'debug', 'log', 'warn', 'error', 'fatal'];
  const colouredSql = '\u001b[37mselect\u001b[0m 1';
  const spanContext = {
    traceId: '0af7651916cd43dd8448eb211c80319c',
    spanId: 'b7ad6b7169203331',
    traceFlags: 1,
  };
  let lines: string[];

  const write = (line: string) => lines.push(line);
  const entries = () => lines.map((line) => JSON.parse(line));

  beforeEach(() => {
    lines = [];
    vi.stubEnv('NEST_LOG_LEVEL', undefined);
    vi.useFakeTimers({ now: new Date('2026-12-23T13:48:38.548Z'), toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe('to a file or a pipe', () => {
    it('should write an entry as one line of JSON', () => {
      new PinoLogger({ write }).log('Subscribed', 'EventSubscriber');

      expect(entries()).toStrictEqual([
        {
          level: 'info',
          time: '2026-12-23T13:48:38.548Z',
          pid: process.pid,
          hostname: hostname(),
          context: 'EventSubscriber',
          msg: 'Subscribed',
        },
      ]);
    });

    it('should write the ids of the trace that the entry belongs to', () => {
      vi.spyOn(trace, 'getActiveSpan').mockReturnValue(trace.wrapSpanContext(spanContext));

      new PinoLogger({ write }).log('Subscribed');

      expect(entries()).toStrictEqual([
        expect.objectContaining({ trace_id: spanContext.traceId, span_id: spanContext.spanId }),
      ]);
    });

    it('should leave out the ids of a span that is not recorded, e.g. during a health check', () => {
      vi.spyOn(trace, 'getActiveSpan').mockReturnValue(trace.wrapSpanContext(INVALID_SPAN_CONTEXT));

      new PinoLogger({ write }).log('Subscribed');

      expect(entries()).toStrictEqual([expect.not.objectContaining({ trace_id: expect.anything() })]);
    });

    it('should write every level under the name that pino gives it', () => {
      const logger = new PinoLogger({ write });

      levels.forEach((level) => logger[level]('message'));

      expect(entries().map(({ level }) => level)).toStrictEqual(['trace', 'debug', 'info', 'warn', 'error', 'fatal']);
    });

    it('should leave out the levels below NEST_LOG_LEVEL', () => {
      vi.stubEnv('NEST_LOG_LEVEL', 'warn');
      const logger = new PinoLogger({ write });

      levels.forEach((level) => logger[level]('message'));

      expect(entries().map(({ level }) => level)).toStrictEqual(['warn', 'error', 'fatal']);
    });

    it('should write an error as err', () => {
      const error = new Error('Connection terminated unexpectedly');

      new PinoLogger({ write }).error('Processing the job failed', error, 'PruneInboxProcessor');

      expect(entries()).toStrictEqual([
        expect.objectContaining({
          context: 'PruneInboxProcessor',
          msg: 'Processing the job failed',
          err: { type: 'Error', message: error.message, stack: error.stack },
        }),
      ]);
    });

    it('should write an error that comes with its stack, as when a shutdown hook fails, as one entry with err', () => {
      const error = new Error('Connection terminated unexpectedly');

      new PinoLogger({ write }).error(error, error.stack);

      expect(entries()).toStrictEqual([
        expect.objectContaining({
          msg: error.message,
          err: { type: 'Error', message: error.message, stack: error.stack },
        }),
      ]);
    });

    it('should write a stack that is passed as text as err, and not to stderr as well', () => {
      const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const stack = 'Error: Not found\n    at AtmService.find (atm.service.ts:12:5)';

      new PinoLogger({ write }).error('Not found', stack, 'ExceptionsHandler');

      expect(entries()).toStrictEqual([
        expect.objectContaining({ context: 'ExceptionsHandler', msg: 'Not found', err: { stack } }),
      ]);
      expect(stderr).not.toHaveBeenCalled();
    });

    it('should keep params apart from the fields of the entry, with the errors among them', () => {
      const reason = new Error('refused');

      new PinoLogger({ write }).log('Retrying', { level: 'param', msg: 'param', reason });

      expect(entries()).toStrictEqual([
        expect.objectContaining({
          level: 'info',
          msg: 'Retrying',
          params: { level: 'param', msg: 'param', reason: { type: 'Error', message: 'refused', stack: reason.stack } },
        }),
      ]);
    });

    it('should write a frozen error with its cause and its errors, although pino cannot serialize it', () => {
      const refused = Object.freeze(new Error('refused'));
      const error = Object.freeze(new AggregateError([refused], 'No machine answers', { cause: refused }));
      const written = { name: 'Error', message: 'refused', stack: refused.stack };

      new PinoLogger({ write }).error('Moving the cash failed', error);
      new PinoLogger({ write }).log('Retrying', { reason: refused });

      expect(entries()).toMatchObject([
        { err: { message: 'No machine answers', stack: error.stack, cause: written, errors: [written] } },
        { params: { reason: written } },
      ]);
    });

    it('should write each message of a call as an entry, in the form that Nest gives it', () => {
      new PinoLogger({ write }).log('Restocked', ['cola']);

      expect(entries().map(({ msg }) => msg)).toStrictEqual(['Restocked', "Array(1) [ 'cola' ]"]);
    });

    it('should remove the colours of a message', () => {
      new PinoLogger({ write }).log(colouredSql);

      expect(entries()).toStrictEqual([expect.objectContaining({ msg: 'select 1' })]);
    });
  });

  describe('to a terminal', () => {
    it('should write a readable line with the scope in front of the message, whose colours it keeps', () => {
      new PinoLogger({ isTTY: true, write }).log(colouredSql, 'MikroORM');

      expect(lines).toStrictEqual([expect.stringContaining(colouredSql)]);
      expect(stripVTControlCharacters(lines[0])).toMatch(/^\[\d{2}:\d{2}:38\.548\] INFO: \[MikroORM\] select 1\n$/);
    });

    it('should write params on one line, and no ids of a trace', () => {
      vi.spyOn(trace, 'getActiveSpan').mockReturnValue(trace.wrapSpanContext(spanContext));

      new PinoLogger({ isTTY: true, write }).log('GET /api/atm 200', { 'url.path': '/api/atm', durationMs: 5 });

      const [, ...rest] = stripVTControlCharacters(lines.join('')).split('\n');
      expect(rest).toStrictEqual(['    params: {"url.path":"/api/atm","durationMs":5}', '']);
    });

    it('should write the stack of an error below its message', () => {
      const frame = 'at PruneInboxProcessor.process (prune-inbox.processor.ts:24:7)';
      const error = new Error('Connection terminated unexpectedly');
      error.stack = `${error}\n    ${frame}`;

      new PinoLogger({ isTTY: true, write }).error('Processing the job failed', error);

      const [message, ...rest] = stripVTControlCharacters(lines.join('')).split('\n');
      expect(message).toMatch(/ERROR: Processing the job failed$/);
      expect(rest.join('\n')).toContain(frame);
    });
  });
});
