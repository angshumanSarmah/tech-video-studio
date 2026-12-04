import vue from '@vitejs/plugin-vue';
import { configDefaults, defineConfig } from 'vitest/config';

/**
 * Tests that drive a whole dry-run pipeline (topic to gate or export, through the job runner and
 * the orchestrator) or a whole multi-call job (every test in `generate.test.ts` runs the
 * Generator job: every board, the post-pass, retries). Each takes 0.3-3 s alone but many times
 * that when the machine is busy, so they get their own project and timeout; every other test
 * keeps Vitest's 5 s default, so a slow unit test still shows up.
 */
const PIPELINE_TESTS = [
  'src/acceptance/**/*.test.ts',
  'src/worker/orchestrator.test.ts',
  'src/worker/jobs/generate.test.ts',
  'src/cli/cli.test.ts',
  'src/cli/commands/replay-generator.test.ts',
];
const PIPELINE_TEST_TIMEOUT_MS = 30_000;

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/{core,server,worker,cli}/**/*.test.ts', 'scripts/**/*.test.ts'],
          exclude: [...configDefaults.exclude, ...PIPELINE_TESTS],
        },
      },
      {
        test: {
          name: 'pipeline',
          environment: 'node',
          include: PIPELINE_TESTS,
          testTimeout: PIPELINE_TEST_TIMEOUT_MS,
        },
      },
      {
        plugins: [vue()],
        test: {
          name: 'web',
          environment: 'jsdom',
          include: ['src/web/**/*.test.ts'],
        },
      },
    ],
  },
});
