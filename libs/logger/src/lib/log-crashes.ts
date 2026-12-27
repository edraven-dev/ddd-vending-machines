import type { PinoLogger } from './pino-logger';

// A start that fails after NestFactory.create ends here too: its rejected `await bootstrap()` is an uncaught exception
export const logCrashes = (logger: PinoLogger): void => {
  process.on('uncaughtException', (error) => {
    // Without a name after it, Nest would take a thrown text for the scope
    logger.fatal('Stopping because of an unhandled error', error, logCrashes.name);
    process.exit(1);
  });
  // An entry about it would go to the same stdout
  process.stdout.on('error', (error) => {
    console.error(error);
    process.exit(1);
  });
};
