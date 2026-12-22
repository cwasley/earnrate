import { describe, expect, test } from 'vitest'
import {
  dealAmount,
  dealDollars,
  parseEnds,
  parseTerms,
  type SavedDeal,
} from '../src/engine/deals.ts'
import { AMEX, deal, saved, type SharedDeal } from './golden/deals-fixtures.ts'

const figures = (amount: string, terms: string | null = null) => {
  const { reward, minimum, cap, unclear } = parseTerms(amount, terms, {
    store: 'Harbor Drug',
    seen: '2026-12-21',
  })
  return [
    reward === null
      ? null
      : reward.kind === 'percent'
        ? `${String(reward.percent)}%`
        : `$${String(reward.dollars)}`,
    minimum,
    cap,
    unclear,
  ]
}

const one = (amount: string, more: Partial<SharedDeal> = {}): SavedDeal => {
  const [found] = saved({ [AMEX]: [deal('Harbor Drug', amount, more)] }).deals
  if (found === undefined) throw new Error('No deal.')
  return found
}

describe('amounts and terms', () => {
  test.each<[string, string | null, unknown[]]>([
    ['10% back', null, ['10%', null, null, false]],
    ['10% cash back', null, ['10%', null, null, false]],
    ['Earn 7.5% back', null, ['7.5%', null, null, false]],
    ['$5 back', null, ['$5', null, null, false]],
    ['$5 cash back', null, ['$5', null, null, false]],
    ['Spend $25, earn $5 back', null, ['$5', 25, null, false]],
    [
      'Spend $1,250.50 or more, get $100 back',
      null,
      ['$100', 1250.5, null, false],
    ],
    [
      'Earn $10 back after you spend $50 or more',
      null,
      ['$10', 50, null, false],
    ],
    [
      'Get a $20 statement credit when you spend $100+',
      null,
      ['$20', 100, null, false],
    ],
    ['$5 back on $25', null, ['$5', 25, null, false]],
    ['5% back on purchases of $50 or more', null, ['5%', 50, null, false]],
    ['10% back up to $50', null, ['10%', null, 50, false]],
    ['10% back, max $25', null, ['10%', null, 25, false]],
    [
      'Earn 10% back on purchases, up to $30 back',
      null,
      ['10%', null, 30, false],
    ],
    [
      'Earn 10% back on purchases of $50 or more, up to a total of $30 back',
      null,
      ['10%', 50, 30, false],
    ],
    ['Spend $50, earn 10% back, up to $25 back', null, ['10%', 50, 25, false]],
    [
      'Spend $50, earn $10 back, up to 3 times (total of $30)',
      null,
      ['$10', 50, 30, false],
    ],
    [
      '10% back',
      'Up to $50 back. Valid online only.',
      ['10%', null, 50, false],
    ],
    ['$10 back', 'Minimum purchase of $60 required.', ['$10', 60, null, false]],
    ['$10 back', '$60 minimum purchase', ['$10', 60, null, false]],
  ])('%s · %s', (amount, terms, want) => {
    expect(figures(amount, terms)).toEqual(want)
  })

  test.each([
    'Up to 10% back',
    'Up to $20 back',
    '10% off',
    '$10 off $50',
    '5X points',
    'Earn 5,000 points',
    '+1 point per dollar',
    'Special offer',
    '10% back on your first $500',
    '10% back on up to $500',
    'Earn 10% back on purchases, up to a total of $30',
    '10% back up to $500 in purchases',
    '10% back up to $500, on purchases of $50 or more',
    '$10 back, up to $30',
    '$20+ back',
    'Spend $50 and',
    '10% or $5 back',
    '5% back in store, 10% back online',
    '110% back',
    '0% back',
    '$0 back',
    'Save $5 on $25',
    '10-15% back',
    '$5-$10 back',
    '$1.5k back',
  ])('%s stays as written, with no dollars', (amount) => {
    const read = one(amount, { terms: 'Spend $1. Up to $50.' })
    expect(read.reward).toBeNull()
    expect(dealAmount(read)).toBe(amount)
    expect(dealDollars(read, 500)).toBeNull()
  })

  test.each([
    ['10% back, up to $20', 'Limit of 1 use. $5 fee applies.'],
    ['10% back, up to $20', 'New customers only.'],
    ['10% back, up to $20', 'On your first purchase.'],
    ['10% back, up to $20', 'Earn 5% back in store.'],
    ['10% back, up to $20', 'On up to $100 in purchases.'],
    ['10% back, up to $20', 'Spend at least the usual.'],
    ['Spend $20, earn $5 back', 'Spend $40 or more.'],
    ['Spend $5, earn $20 back', null],
    ['Spend $20, earn $10 back', 'Up to $5 back.'],
    ['Spend $20, earn $10 back, up to 3 times (total of $25)', null],
    ['Spend $20, earn $10 back', 'Up to 3 times.'],
    ['Spend $20, earn 10% back', 'Up to $50.'],
    ['Spend $20, earn 10% back', 'Up to $50 back per month.'],
    ['Spend $20, earn $10 back', 'Valid 1/1/2027 to 2/1/2027'],
    ['Spend $20, earn $10 back', 'Expires 2/30/2027'],
    ['Spend $20, earn $10 back', 'Online or in store only'],
    ['Spend $20, earn $10 back', 'Online'],
  ])('%s with “%s” gives no dollars', (amount, terms) => {
    const read = one(amount, { terms })
    expect(read.unclear).toBe(true)
    expect(dealDollars(read, 500)).toBeNull()
  })

  test('a way of buying is read from the terms, and one that disagrees is unclear', () => {
    expect(one('10% back', { terms: 'Valid online only.' }).channel).toBe(
      'online',
    )
    expect(one('10% back', { terms: 'In-store purchases only.' }).channel).toBe(
      'in_store',
    )
    expect(one('10% back', { terms: 'Online or in store.' }).channel).toBeNull()
    const both = one('10% back, up to $5', {
      terms: 'Online only.',
      channel: 'in_store',
    })
    expect(both.unclear).toBe(true)
  })

  test('deal dollars', () => {
    const pays = (amount: string, spend: number) =>
      dealDollars(one(amount), spend)
    expect(pays('Spend $50, get 10% back up to $5', 62)).toBe(5)
    expect(pays('Spend $50, get 10% back up to $50', 62.99)).toBe(6.29)
    expect(pays('Spend $50, get 7% back up to $50', 57.3)).toBe(4.01)
    expect(pays('Spend $50, get 10% back', 500)).toBeNull()
    expect(pays('10% back up to $50', 500)).toBeNull()
    expect(pays('Spend $50, earn $10 back', 49.99)).toBeNull()
    expect(pays('Spend $50, earn $10 back', 50)).toBe(10)
    expect(pays('$10 back', 500)).toBeNull()
    expect(pays('10% back', 500)).toBeNull()
  })
})

describe('end dates', () => {
  const on = (text: string, seen: string) => parseEnds(text, seen)?.date ?? null

  test.each([
    ['Expires 1/30/27', '2027-01-30'],
    ['Expires 01/30/2027', '2027-01-30'],
    ['Exp. 1/30/27', '2027-01-30'],
    ['Ends Jan 30, 2027', '2027-01-30'],
    ['Valid through January 30, 2027', '2027-01-30'],
    ['Ends on Jan 30', '2027-01-30'],
    ['1/30', '2027-01-30'],
    ['2027-01-30', '2027-01-30'],
    ['Expires 2/29/28', '2028-02-29'],
    ['Ends today', '2026-12-21'],
    ['Expires tomorrow', '2026-12-22'],
    ['5 hours left', '2026-12-21'],
  ])('%s', (text, date) => {
    expect(on(text, '2026-12-21')).toBe(date)
  })

  test.each([
    'Expires 2/29/27',
    'Expires 13/1/27',
    'Expires 30/1/27',
    'Ends soon',
    'While supplies last',
    'Expires 1/30/27 or 2/28/27',
    '48 hours left',
    'Expires',
    '',
  ])('“%s” is not guessed', (text) => {
    expect(on(text, '2026-12-21')).toBeNull()
  })

  test('days left count from the day the page was seen, over a month or a year', () => {
    expect(on('10d left', '2026-12-21')).toBe('2026-12-31')
    expect(on('11 days left', '2026-12-21')).toBe('2027-01-01')
    expect(on('Expires in 3 days', '2027-02-26')).toBe('2027-03-01')
    expect(on('3 days left', '2028-02-26')).toBe('2028-02-29')
    expect(on('1 day left', '2026-12-31')).toBe('2027-01-01')
    expect(on('0 days left', '2026-12-31')).toBe('2026-12-31')
  })

  test('with no year, the next such day unless it has just passed', () => {
    expect(on('Ends Jan 2', '2026-12-31')).toBe('2027-01-02')
    expect(on('Ends Dec 28', '2027-01-03')).toBe('2026-12-28')
    expect(on('Ends Dec 20', '2026-12-21')).toBe('2026-12-20')
    expect(on('Ends 7/1', '2026-12-21')).toBe('2027-07-01')
    expect(on('Ends Jun 1', '2026-12-31')).toBe('2027-06-01')
  })
})
