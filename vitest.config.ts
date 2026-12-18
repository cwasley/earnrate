import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Parallel agents each run the suite on one machine, and a dozen workers each
// starve the CPU until tests time out. Locally the default is half the cores;
// EARNRATE_TEST_WORKERS sets it (a count, or a share like "25%"). CI keeps
// Vitest's own default.
const fromEnv = process.env.EARNRATE_TEST_WORKERS
const maxWorkers =
  fromEnv !== undefined
    ? /^\d+$/.test(fromEnv)
      ? Number(fromEnv)
      : fromEnv
    : process.env.CI
      ? undefined
      : Math.max(1, Math.floor(availableParallelism() / 2))

export default defineConfig({
  resolve: {
    alias: {
      'cloudflare:workers': fileURLToPath(
        new URL('tests/stubs/cloudflare-workers.ts', import.meta.url),
      ),
      'earnrate:report-codes': fileURLToPath(
        new URL('tests/stubs/report-codes.ts', import.meta.url),
      ),
    },
  },
  test: {
    ...(maxWorkers === undefined ? {} : { maxWorkers }),
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    globalSetup: ['tests/catalog-setup.ts'],
    setupFiles: ['tests/catalog-cache.ts'],
    // No checks/sources.json, whatever this checkout holds: a test that wants
    // one names its own fixture.
    env: { EARNRATE_CHECKS: '' },
    // The fee-math tests take about three times as long on CI runners as on
    // a laptop, and timed out at the 5-second default.
    testTimeout: 20_000,
    // So the alias above reaches the library's own import.
    server: { deps: { inline: ['@cloudflare/workers-oauth-provider'] } },
  },
})
