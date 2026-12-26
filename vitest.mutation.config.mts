import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * Ultra-fast pure-Node Vitest config for StrykerJS mutation testing.
 * Avoids jsdom creation overhead (~145x faster) and runs pure-logic unit tests
 * covering our mutated core modules (codec, extract, simulateWorld, gameConfigSync, planGuard).
 */
export default defineConfig({
  test: {
    include: [
      'src/lib/plan/__tests__/*.test.ts',
      'src/lib/sim/world/__tests__/*.test.ts',
      'src/lib/game/__tests__/gameConfigSync.test.ts',
      'src/lib/game/__tests__/planGuard.test.ts',
      'src/lib/state/__tests__/plannerStore.test.ts',
    ],
    exclude: ['**/node_modules/**', '**/dist/**'],
    environment: 'node',
    globals: true,
    testTimeout: 10000,
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
});
