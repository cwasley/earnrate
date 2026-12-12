import { describe, expect, test } from 'vitest'
import { stampedCommit } from '../scripts/build-stamp.ts'
import { runningText } from '../src/mcp/running.ts'

describe('the build a Worker says it runs', () => {
  test('names the commit and data version only when the build has them', () => {
    expect(runningText('0.2.45')).toBe('0.2.45')
    expect(
      runningText('0.2.45', { commit: 'a1b2c3d', dataVersion: '2026.12.12.2' }),
    ).toBe('0.2.45 (a1b2c3d, data 2026.12.12.2)')
    expect(runningText('0.2.45', { dataVersion: '2026.12.12.2' })).toBe(
      '0.2.45 (data 2026.12.12.2)',
    )
  })

  test('marks a commit built with uncommitted changes', () => {
    expect(stampedCommit('a1b2c3d', '')).toBe('a1b2c3d')
    expect(stampedCommit('a1b2c3d', ' M data/VERSION\n')).toBe('a1b2c3d-dirty')
  })
})
