/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
const config = {
  packageManager: 'npm',
  testRunner: 'vitest',
  vitest: {
    configFile: 'vitest.mutation.config.mts',
    related: true,
  },
  mutate: [
    'src/lib/plan/codec.ts',
    'src/lib/plan/extract.ts',
    'src/lib/sim/world/simulateWorld.ts',
    'src/lib/game/gameConfigSync.ts',
    'src/lib/game/planGuard.ts',
  ],
  ignoreStatic: true,
  tempDirName: '.stryker-tmp',
  incremental: true,
  incrementalFile: 'reports/mutation/stryker-incremental.json',
  reporters: ['clear-text', 'progress', 'json'],
  jsonReporter: {
    fileName: 'reports/mutation/mutation.json',
  },
  concurrency: 6,
  timeoutMS: 15000,
  timeoutFactor: 2.5,
  coverageAnalysis: 'perTest',
};

export default config;
