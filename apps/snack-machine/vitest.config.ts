import { defineConfig, mergeConfig } from 'vitest/config';
import nest from '../../tools/vitest/nest.ts';

export default mergeConfig(
  nest,
  // Not the default port, so the specs also run beside a running app
  defineConfig({ test: { name: 'snack-machine', env: { GRPC_URL: 'localhost:40152' } } }),
);
