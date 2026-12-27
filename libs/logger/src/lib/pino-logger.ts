import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import { stripVTControlCharacters } from 'node:util';
import { type Level, type Logger, pino } from 'pino';
import { prettyFactory } from 'pino-pretty';

const PINO_LEVELS: Record<LogLevel, Level> = {
  verbose: 'trace',
  debug: 'debug',
  log: 'info',
  warn: 'warn',
  error: 'error',
  fatal: 'fatal',
};

export interface LogOutput {
  readonly isTTY?: boolean;
  write(line: string): unknown;
}

export class PinoLogger extends ConsoleLogger {
  private readonly readable: boolean;
  private readonly pino: Logger;

  constructor(output: LogOutput = process.stdout) {
    // Without json, Nest also prints each stack as text to stderr
    super({ json: true });
    this.readable = output.isTTY === true;
    const prettify = prettyFactory({
      ignore: 'pid,hostname,context',
      // Without a function, pino-pretty breaks the colours in a message, e.g. those of MikroORM's SQL
      messageFormat: ({ msg }) => String(msg),
    });
    const serializeError = (error: Error) => {
      try {
        return pino.stdSerializers.err(error);
      } catch {
        // It writes to the error, which a frozen one refuses. Nest's only reads it
        return this.serializeError(error);
      }
    };
    this.pino = pino(
      {
        // Nest has already left out the levels below NEST_LOG_LEVEL
        level: 'trace',
        timestamp: pino.stdTimeFunctions.isoTime,
        formatters: { level: (level) => ({ level }) },
        serializers: {
          err: serializeError,
          params: (params: Record<string, unknown>) =>
            Object.fromEntries(
              Object.entries(params).map(([key, value]) => [
                key,
                value instanceof Error ? serializeError(value) : value,
              ]),
            ),
        },
      },
      this.readable ? { write: (line) => output.write(prettify(line)) } : output,
    );
  }

  protected override printMessages(
    messages: unknown[],
    context?: string,
    logLevel: LogLevel = 'log',
    _writeStreamType?: 'stdout' | 'stderr',
    errorStack?: unknown,
    params?: Record<string, unknown>,
  ): void {
    const { messages: withoutError, error } = this.extractJsonError(messages);
    const err = error ?? (errorStack ? { stack: errorStack } : undefined);
    for (const message of withoutError) {
      const text = this.stringifyMessage(message, logLevel);
      this.pino[PINO_LEVELS[logLevel]](
        { context, params, err },
        this.readable ? this.formatContext(context ?? '') + text : stripVTControlCharacters(text),
      );
    }
  }
}
