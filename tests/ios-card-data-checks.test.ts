import { beforeAll, describe, expect, test } from 'vitest'
import {
  buildEngine,
  checked,
  loadedWith,
  review,
} from './ios-card-data-helpers.ts'

beforeAll(buildEngine)

describe("a card's checked day", () => {
  test.each([
    '{}',
    JSON.stringify({ 'chase-sapphire-preferred': '2026-12-01' }),
    JSON.stringify({ 'amex-platinum': '2026-12-6' }),
    JSON.stringify({ 'amex-platinum': '2026-02-30' }),
    JSON.stringify({ 'amex-platinum': 'Dec 1, 2026' }),
    JSON.stringify({ 'amex-platinum': 20261201 }),
    JSON.stringify({ 'amex-platinum': null }),
    JSON.stringify({ 'amex-platinum': '2026-12-06' }),
    JSON.stringify({ 'amex-platinum': '2026-10-31' }),
    JSON.stringify(['amex-platinum', '2026-12-01']),
    'null',
    '"2026-12-01"',
    'not json',
  ])(
    'a check that is missing, malformed, in the future or before the review is left out: %s',
    (checks) => {
      expect(checked(loadedWith(checks))).toBe(
        `Checked against the bank's terms ${review()}.`,
      )
    },
  )
})
