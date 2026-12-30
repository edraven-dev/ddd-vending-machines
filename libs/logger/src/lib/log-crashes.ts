import { SpanStatusCode, trace } from '@opentelemetry/api';
import type { PinoLogger } from './pino-logger';

// Nothing else ends the span of the request that crashed the app
const endActiveSpan = (): void => {
  const span = trace.getActiveSpan();
  if (span?.isRecording()) {
    span.setStatus({ code: SpanStatusCode.ERROR }).end();
  }
};

// A start that fails after NestFactory.create ends here too: nothing handles the rejection of `bootstrap()`, and Node
// turns that into an uncaught exception
export const logCrashes = (logger: PinoLogger, beforeExit: (logger: PinoLogger) => Promise<void>): void => {
  process.on('uncaughtException', (error) => {
    // Without a name after it, Nest would take a thrown text for the scope
    logger.fatal('Stopping because of an unhandled error', error, logCrashes.name);
    endActiveSpan();
    void beforeExit(logger).finally(() => process.exit(1));
  });
  // An entry about it would go to the same stdout
  process.stdout.on('error', (error) => {
    console.error(error);
    process.exit(1);
  });
};
