import { defineConfig } from 'vitest/config';

export default defineConfig({
  oxc: { decorator: { legacy: true, emitDecoratorMetadata: true } },
  test: {
    globals: true,
    root: './',
    globalSetup: [`${import.meta.dirname}/../../libs/events/src/test/integration/support/global-setup.ts`],
    setupFiles: [`${import.meta.dirname}/logger.setup.ts`],
    include: ['src/**/*.int-spec.ts'],
    // The specs empty their database. From the shell, NODE_ENV could make it the one of the app, and DB_NAME the same
    // one for all apps
    env: { NODE_ENV: 'test', DB_NAME: '' },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
