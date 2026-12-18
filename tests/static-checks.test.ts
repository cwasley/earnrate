import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const script = fileURLToPath(
  new URL('../scripts/static-checks.ts', import.meta.url),
)

describe('static-checks CLI', () => {
  it('runs when started directly instead of exiting silently', () => {
    const result = spawnSync(process.execPath, [script, 'nonsense'], {
      encoding: 'utf8',
    })
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('Unknown check: nonsense')
  })
})
