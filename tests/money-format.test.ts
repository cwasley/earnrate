import { describe, expect, it } from 'vitest'
import { dollarsAndCents, money } from '../src/engine/text.ts'

const amounts = [
  0,
  -0,
  0.4,
  0.005,
  0.004,
  1,
  4,
  95,
  618,
  2800,
  11000,
  1234567.891,
  0.1 + 0.2,
  1e21,
  Number.MAX_SAFE_INTEGER,
  Number.NaN,
  Number.POSITIVE_INFINITY,
]
for (let i = 0; i < 2000; i++) amounts.push((i * 7919) / 97, i * 13.37, i)

const localized = (n: number, minimumFractionDigits: number) =>
  `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits, maximumFractionDigits: 2 })}`

describe('money formatting', () => {
  it('reads as toLocaleString did for every amount and sign', () => {
    for (const a of amounts)
      for (const n of [a, -a]) {
        expect(money(n)).toBe(localized(n, Number.isInteger(n) ? 0 : 2))
        expect(dollarsAndCents(n)).toBe(localized(n, 2))
      }
  })
})
