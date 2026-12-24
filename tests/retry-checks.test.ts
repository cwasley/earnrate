import { expect, test } from 'vitest'
import { retryChecks, type Result } from '../scripts/retry-checks.ts'

const ANSWERS = 'answers in a browser'
const QUIET = 'logs no errors'
const passed: Result[] = [
  { name: ANSWERS, ok: true, detail: '1. Costco' },
  { name: QUIET, ok: true, detail: '' },
]
const failed: Result[] = [
  { name: ANSWERS, ok: false, detail: 'no answer' },
  { name: QUIET, ok: false, detail: '404 app.js' },
]

// Each try takes `takes` ms on a clock only the test moves.
async function run(tries: Result[][], takes = 5000) {
  let time = 0
  const starts: number[] = []
  const results = await retryChecks(
    () => {
      const now = tries[Math.min(starts.length, tries.length - 1)] ?? []
      starts.push(time)
      time += takes
      return Promise.resolve(now)
    },
    {
      now: () => time,
      sleep: (ms) => {
        time += ms
        return Promise.resolve()
      },
    },
  )
  return { results, starts }
}

test('a first try that passes is reported as it is', async () => {
  const { results, starts } = await run([passed])
  expect(results).toEqual(passed)
  expect(starts).toEqual([0])
})

test('a pass on a later try says so, with what failed first', async () => {
  const { results, starts } = await run([failed, failed, passed])
  expect(starts).toEqual([0, 15_000, 30_000])
  expect(results.every((r) => r.ok && r.retried)).toBe(true)
  expect(results.map((r) => r.detail)).toEqual([
    'PASSED ONLY ON TRY 3, after 35 s; at first: no answer',
    'PASSED ONLY ON TRY 3, after 35 s; at first: 404 app.js',
  ])
})

test('only the check that failed is marked as retried', async () => {
  const flaky = [passed[0], failed[1]] as Result[]
  const { results } = await run([flaky, passed])
  expect(results[0]).toEqual(passed[0])
  expect(results[1]).toMatchObject({ ok: true, retried: true })
})

test('a real problem still fails, and no try starts after 90 seconds', async () => {
  const { results, starts } = await run([failed], 17_000)
  expect(starts).toEqual([0, 27_000, 54_000, 81_000])
  expect(results.map((r) => r.ok)).toEqual([false, false])
  expect(results[1]?.detail).toBe('404 app.js (4 tries over 98 s)')
})

test('checks that take turns failing never pass', async () => {
  const one = [passed[0], failed[1]] as Result[]
  const other = [failed[0], passed[1]] as Result[]
  const { results } = await run([one, other, one, other, one, other, one])
  expect(results.some((r) => !r.ok)).toBe(true)
})
