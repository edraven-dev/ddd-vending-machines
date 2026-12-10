import { defineConfig, mergeConfig } from 'vitest/config';
import integration from '../../tools/vitest/integration.ts';

export default mergeConfig(integration, defineConfig({ test: { name: 'snack-machine-integration' } }));
