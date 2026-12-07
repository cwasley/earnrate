import { describe, expect, test } from 'vitest'
import { scan, type Finding } from './no-minus-helpers.ts'

const flagged = (text: string) => {
  const out: Finding[] = []
  scan('t', text, out)
  return out.length > 0
}

describe('the no-minus sweeps find every way a negative figure is written', () => {
  test.for([
    'it adds −$90 a year',
    '−1%',
    'Costs −$4.00',
    " · +−$90 if you'd use all its credits",
    'a −$95 fee',
    '− $5',
    '-$90',
    'nets -90 a year',
    '(-$4.00)',
    '-1 percentage points',
    '$-90',
    'it adds –$90 a year',
    'it adds –90 a year',
    '—$90',
    '$–90',
    '‒$12',
    '－$12',
  ])('flags %j', (text) => {
    expect(flagged(text)).toBe(true)
  })

  test.for([
    'Oct 27 – Oct 30, 2026',
    'Dec 20, 2026 – Jan 4, 2027',
    '$95 – $695 a year',
    '$95–$695',
    '1%–2%',
    '3–5 business days',
    '2026-12-06',
    'chase-5',
    '1-800-555-0100',
    '/cards/amex-gold-2',
    'it still costs $90 a year',
    'Costs $590',
    'costs 1%',
  ])('passes %j', (text) => {
    expect(flagged(text)).toBe(false)
  })
})
