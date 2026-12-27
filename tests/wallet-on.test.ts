import { afterEach, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { businessDaysAfter } from '../src/engine/dated-actions.ts'
import { idealHolding } from '../src/engine/explore.ts'
import { pickedCategories } from '../src/engine/evaluate.ts'
import { addDays, periodKey } from '../src/engine/periods.ts'
import {
  addToWallet,
  updateInWallet,
  type CardInput,
} from '../src/engine/wallet-change.ts'
import { heldOn, walletOn } from '../src/engine/wallet-on.ts'
import type { Card } from '../src/schema/card.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import { baseWallet } from './golden/fixtures.ts'

const catalog = await loadCatalog()
const ID = 'usbank-cash-plus'
const cardOf = (id: string): Card => {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}
const CASH = cardOf(ID)

const daysFrom = (from: string, to: string) => {
  const days: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d)
  return days
}
// 2028 is a leap year.
const YEAR = daysFrom('2028-01-01', '2028-12-31')

type Picks = Record<string, string[]>
const NOW: Picks = {
  'five-percent': ['fast-food', 'movie-theaters'],
  'two-percent': ['gas-ev-charging'],
}
const NEXT: Picks = {
  'five-percent': ['gyms-fitness', 'cell-phone'],
  'two-percent': ['restaurants'],
}
const cash = (card: object = {}): Wallet =>
  WalletSchema.parse({ version: 1, cards: [{ id: ID, ...card }] })
const quarterOf = (date: string) => periodKey('quarter', date, null) ?? ''

// What answers count on `date`, by choice, from the wallet as it's saved.
const counted = (wallet: Wallet, date: string, card = CASH): Picks => {
  const cards = { ...catalog, cards: [card] }
  const held = walletOn(cards, wallet, date).cards[0]
  if (!held) throw new Error('no card')
  const { picked } = pickedCategories(card, held, date)
  return Object.fromEntries(
    [...picked].map(([id, p]) => [id, p.options.map((o) => o.id)]),
  )
}

const saved = (wallet: Wallet, input: Omit<CardInput, 'id'>, today: string) => {
  const change = updateInWallet(catalog, wallet, { id: ID, ...input }, today)
  if (!change.ok) throw new Error(change.error)
  return WalletSchema.parse(change.wallet)
}
const refused = (wallet: Wallet, input: Omit<CardInput, 'id'>, today: string) =>
  !updateInWallet(catalog, wallet, { id: ID, ...input }, today).ok

const QUARTERS = [
  { next: '2028-Q2', from: '2028-02-15', by: '2028-03-26', on: '2028-04-01' },
  { next: '2028-Q3', from: '2028-05-17', by: '2028-06-25', on: '2028-07-01' },
  { next: '2028-Q4', from: '2028-08-17', by: '2028-09-25', on: '2028-10-01' },
  { next: '2029-Q1', from: '2028-11-17', by: '2028-12-26', on: '2029-01-01' },
]

// The saving days after the bank's last one, and the first day each counts.
const LATE: Record<string, string> = {
  '2028-03-27': '2028-04-01',
  '2028-03-28': '2028-04-01',
  '2028-03-29': '2028-04-03',
  '2028-03-30': '2028-04-04',
  '2028-03-31': '2028-04-05',
  '2028-06-26': '2028-07-01',
  '2028-06-27': '2028-07-01',
  '2028-06-28': '2028-07-03',
  '2028-06-29': '2028-07-05',
  '2028-06-30': '2028-07-06',
  '2028-09-26': '2028-10-01',
  '2028-09-27': '2028-10-02',
  '2028-09-28': '2028-10-03',
  '2028-09-29': '2028-10-04',
  '2028-09-30': '2028-10-04',
  '2028-12-27': '2029-01-02',
  '2028-12-28': '2029-01-03',
  '2028-12-29': '2029-01-04',
  '2028-12-30': '2029-01-04',
  '2028-12-31': '2029-01-04',
}

describe('picks saved ahead, on every day of a year', () => {
  test('each day either saves them for the next quarter or refuses', () => {
    for (const today of YEAR) {
      const quarter = QUARTERS.find((q) => today < q.on)
      if (!quarter) throw new Error(today)
      const start = cash({ chosen: { period: quarterOf(today), picks: NOW } })
      if (today < quarter.from) {
        expect(refused(start, { nextPicks: NEXT }, today), today).toBe(true)
        continue
      }
      const after = saved(start, { nextPicks: NEXT }, today)
      const first = today > quarter.by ? LATE[today] : quarter.on
      const next = after.cards[0]?.next_chosen
      expect(next?.period, today).toBe(quarter.next)
      expect(next?.starts, today).toEqual(
        first === quarter.on
          ? undefined
          : { 'five-percent': first, 'two-percent': first },
      )
      expect(after.cards[0]?.chosen).toEqual(start.cards[0]?.chosen)
      for (const day of daysFrom(today, addDays(quarter.on, 200)))
        expect(counted(after, day), `${today}, then ${day}`).toEqual(
          day < quarter.on
            ? NOW
            : quarterOf(day) === quarter.next && day >= (first ?? '')
              ? NEXT
              : {},
        )
    }
  })

  test("picks for this quarter, saved on any day, count that day and win over a waiting set's", () => {
    for (const today of YEAR) {
      const ahead = { period: quarterOf(today), picks: NEXT }
      const five = { 'five-percent': ['home-utilities'] }
      const after = saved(cash({ next_chosen: ahead }), { picks: five }, today)
      expect(counted(after, today), today).toEqual({ ...NEXT, ...five })
      const cleared = saved(after, { picks: { 'five-percent': [] } }, today)
      expect(counted(cleared, today), today).toEqual({
        'two-percent': NEXT['two-percent'],
      })
    }
  })

  test('answers change on the first day and not before, in all four quarters', () => {
    for (const { next, on } of QUARTERS) {
      const wallet = cash({
        chosen: { period: quarterOf(addDays(on, -1)), picks: NOW },
        next_chosen: { period: next, picks: NEXT },
      })
      expect(counted(wallet, addDays(on, -1))).toEqual(NOW)
      expect(counted(wallet, on)).toEqual(NEXT)
    }
  })
})

const PERIODS = catalog.cards.filter((c) =>
  c.choices.some((x) => x.period !== 'until_changed'),
)
const yearly: Card = {
  ...CASH,
  choices: CASH.choices.map((c) => ({ ...c, period: 'calendar_year' })),
}

describe('every card with picks for a period', () => {
  test('the data has quarterly and monthly ones', () => {
    expect(PERIODS.map((c) => c.id)).toContain(ID)
    const kinds = PERIODS.flatMap((c) => c.choices.map((x) => x.period))
    expect([...new Set(kinds)].sort()).toEqual(['month', 'quarter'])
  })

  test.each<[string, Card]>([
    ...PERIODS.map((c): [string, Card] => [c.id, c]),
    ['yearly', yearly],
  ])(
    '%s: next picks count in their own period and on no other day',
    (_id, card) => {
      const options = (from: number): Picks =>
        Object.fromEntries(
          card.choices.map((c) => [
            c.id,
            Object.keys(c.options).slice(from, from + c.pick),
          ]),
        )
      const kind = card.choices[0]?.period
      if (!kind || kind === 'until_changed') throw new Error(card.id)
      const key = (day: string) => periodKey(kind, day, null) ?? ''
      const days = daysFrom('2027-01-01', '2029-01-31')
      for (const period of new Set(days.map(key))) {
        const first = days.find((d) => key(d) === period) ?? ''
        const before = key(addDays(first, -1))
        const wallet = WalletSchema.parse({
          cards: [
            {
              id: card.id,
              chosen: { period: before, picks: options(0) },
              next_chosen: { period, picks: options(1) },
            },
          ],
        })
        for (const day of days)
          expect(counted(wallet, day, card), `${period} on ${day}`).toEqual(
            key(day) === period
              ? options(1)
              : key(day) === before
                ? options(0)
                : {},
          )
      }
    },
  )

  test('a pick kept until changed is never replaced by one made ahead', () => {
    for (const card of catalog.cards)
      for (const choice of card.choices) {
        if (choice.period !== 'until_changed') continue
        const [now = '', next = ''] = Object.keys(choice.options)
        const wallet = WalletSchema.parse({
          cards: [
            {
              id: card.id,
              chosen: { period: '2027', picks: { [choice.id]: [now] } },
              next_chosen: { period: '2028', picks: { [choice.id]: [next] } },
            },
          ],
        })
        for (const day of YEAR)
          expect(counted(wallet, day, card)[choice.id]).toEqual([now])
      }
  })

  test('beside a quarterly pick, one kept until changed carries over', () => {
    const mixed: Card = {
      ...CASH,
      choices: CASH.choices.map((c) =>
        c.id === 'two-percent' ? { ...c, period: 'until_changed' } : c,
      ),
    }
    const wallet = cash({
      chosen: { period: '2028-Q1', picks: NOW },
      next_chosen: { period: '2028-Q2', picks: NEXT },
    })
    expect(counted(wallet, '2028-04-01', mixed)).toEqual({
      'five-percent': NEXT['five-percent'],
      'two-percent': NOW['two-percent'],
    })
  })
})

describe('next picks', () => {
  const waiting = (next: object = {}, card: object = {}) =>
    cash({
      chosen: { period: '2027-Q1', picks: NOW },
      next_chosen: { period: '2027-Q2', picks: NEXT, ...next },
      ...card,
    })

  test('one choice made late waits for its own day', () => {
    const wallet = waiting({ starts: { 'two-percent': '2027-04-02' } })
    const five = { 'five-percent': NEXT['five-percent'] }
    expect(counted(wallet, '2027-03-31')).toEqual(NOW)
    expect(counted(wallet, '2027-04-01')).toEqual(five)
    expect(counted(wallet, '2027-04-02')).toEqual(NEXT)
    const [held] = walletOn(catalog, wallet, '2027-04-01').cards
    expect(held?.next_chosen).toEqual({
      period: '2027-Q2',
      picks: { 'two-percent': NEXT['two-percent'] },
      starts: { 'two-percent': '2027-04-02' },
    })
    expect(walletOn(catalog, wallet, '2027-04-02').cards[0]).not.toHaveProperty(
      'next_chosen',
    )
  })

  test("with only one of two choices picked, the other's old pick ends", () => {
    const five = { 'five-percent': NEXT['five-percent'] }
    const wallet = waiting({ picks: five })
    expect(counted(wallet, '2027-03-31')).toEqual(NOW)
    expect(counted(wallet, '2027-04-01')).toEqual(five)
  })

  test("a pick already saved for the new quarter isn't wiped by them", () => {
    const wallet = waiting(
      { picks: { 'five-percent': NEXT['five-percent'] } },
      {
        chosen: {
          period: '2027-Q2',
          picks: { 'two-percent': NOW['two-percent'] },
        },
      },
    )
    expect(counted(wallet, '2027-04-01')).toEqual({
      'five-percent': NEXT['five-percent'],
      'two-percent': NOW['two-percent'],
    })
  })

  test('a category no longer offered, a repeat and one too many are left out', () => {
    const some = waiting({
      picks: {
        'five-percent': [
          'dropped-by-the-bank',
          'constructor',
          'gyms-fitness',
          'gyms-fitness',
          'cell-phone',
          'fast-food',
        ],
        'two-percent': ['dropped-by-the-bank'],
        'no-such-choice': ['restaurants'],
      },
    })
    expect(counted(some, '2027-04-01')).toEqual({
      'five-percent': NEXT['five-percent'],
    })
    const none = waiting({ picks: { 'two-percent': ['dropped-by-the-bank'] } })
    expect(walletOn(catalog, none, '2027-04-01')).toBe(none)
    expect(counted(none, '2027-04-01')).toEqual({})
  })

  test('a wallet they change nothing in is the same wallet, not a copy', () => {
    const base = baseWallet()
    for (const day of YEAR) expect(walletOn(catalog, base, day)).toBe(base)
    const wallet = waiting()
    expect(walletOn(catalog, wallet, '2027-03-31')).toBe(wallet)
    const unknown = WalletSchema.parse({
      cards: [
        { id: 'not-a-card', next_chosen: { period: '2027-Q2', picks: NEXT } },
      ],
    })
    expect(walletOn(catalog, unknown, '2027-04-01')).toBe(unknown)
  })

  test('once its quarter ends, the newer set stands as the latest picks', () => {
    const late = { starts: { 'two-percent': '2027-04-02' } }
    for (const wallet of [waiting(), waiting(late)])
      for (const day of ['2027-07-01', '2027-12-31', '2028-03-31']) {
        const latest = cash({ chosen: { period: '2027-Q2', picks: NEXT } })
        expect(walletOn(catalog, wallet, day)).toEqual(latest)
      }
    const five = { 'five-percent': NEXT['five-percent'] }
    const one = walletOn(catalog, waiting({ picks: five }), '2027-07-01')
    expect(one.cards[0]?.chosen).toEqual({ period: '2027-Q2', picks: five })
  })

  test('an older set never takes the place of newer picks', () => {
    const wallet = waiting(
      {},
      {
        chosen: { period: '2027-Q3', picks: { 'five-percent': ['fast-food'] } },
      },
    )
    for (const day of ['2027-07-01', '2027-10-01'])
      expect(walletOn(catalog, wallet, day)).toBe(wallet)
    expect(counted(wallet, '2027-06-20')).toEqual(NEXT)
  })

  test('asking twice gives the same, and the saved wallet is untouched', () => {
    const wallet = waiting({ starts: { 'two-percent': '2027-04-02' } })
    const before = structuredClone(wallet)
    for (const day of [
      '2027-04-01',
      '2027-04-02',
      '2027-06-30',
      '2027-07-01',
    ]) {
      const once = walletOn(catalog, wallet, day)
      expect(walletOn(catalog, once, day)).toEqual(once)
    }
    expect(wallet).toEqual(before)
  })
})

describe('saving next picks', () => {
  const MARCH = cash({ chosen: { period: '2027-Q1', picks: NOW } })

  test('the same as this quarter', () => {
    const [held] = walletOn(catalog, MARCH, '2027-03-14').cards
    const after = saved(
      MARCH,
      { nextPicks: held?.chosen?.picks ?? {} },
      '2027-03-14',
    )
    expect(counted(after, '2027-03-31')).toEqual(NOW)
    expect(counted(after, '2027-04-01')).toEqual(NOW)
    expect(counted(after, '2027-07-01')).toEqual({})
  })

  test('one choice at a time, each with its own start day', () => {
    const five = { 'five-percent': NEXT['five-percent'] ?? [] }
    const two = { 'two-percent': NEXT['two-percent'] ?? [] }
    const onTime = saved(MARCH, { nextPicks: five }, '2027-03-26')
    const both = saved(onTime, { nextPicks: two }, '2027-03-30')
    expect(both.cards[0]?.next_chosen).toEqual({
      period: '2027-Q2',
      picks: NEXT,
      starts: { 'two-percent': '2027-04-02' },
    })
    expect(saved(both, { nextPicks: NEXT }, '2027-03-31')).toEqual(both)
    const fewer = saved(
      both,
      { nextPicks: { 'five-percent': ['cell-phone'] } },
      '2027-03-31',
    )
    expect(fewer.cards[0]?.next_chosen?.starts).toEqual({
      'two-percent': '2027-04-02',
    })
    const changed = saved(
      both,
      { nextPicks: { 'five-percent': ['cell-phone', 'fast-food'] } },
      '2027-03-31',
    )
    expect(changed.cards[0]?.next_chosen?.starts).toEqual({
      'two-percent': '2027-04-02',
    })
    const cleared = saved(
      both,
      { nextPicks: { 'two-percent': [] } },
      '2027-03-31',
    )
    expect(cleared.cards[0]?.next_chosen).toEqual({
      period: '2027-Q2',
      picks: five,
    })
    const none = saved(
      cleared,
      { nextPicks: { 'five-percent': [] } },
      '2027-03-31',
    )
    expect(none).toEqual(MARCH)
  })

  test('a correction after the last day keeps the choice’s first start day', () => {
    const grocery = { 'two-percent': ['grocery-stores'] }
    const cases: [string, string, string | undefined][] = [
      ['2027-03-26', '2027-03-31', undefined],
      ['2027-03-27', '2027-03-31', undefined],
      ['2027-03-30', '2027-03-31', '2027-04-02'],
      ['2027-03-31', '2027-03-31', '2027-04-05'],
    ]
    for (const [first, then, day] of cases) {
      const before = saved(MARCH, { nextPicks: NEXT }, first)
      const after = saved(before, { nextPicks: grocery }, then)
      const next = after.cards[0]?.next_chosen
      expect(next?.starts?.['two-percent'], first).toBe(day)
      expect(next?.picks['two-percent']).toEqual(['grocery-stores'])
      expect(counted(after, day ?? '2027-04-01')).toEqual({
        ...NEXT,
        ...grocery,
      })
    }
  })

  test('chips cleared to pick others keep the choice’s first start day', () => {
    const swap = (
      first: string,
      then: string,
      from: string | undefined,
      input: 'picks' | 'nextPicks' = 'nextPicks',
    ) => {
      const start = saved(MARCH, { nextPicks: NEXT }, first)
      const none = saved(start, { [input]: { 'five-percent': [] } }, then)
      const one = saved(
        none,
        {
          [input]: { 'five-percent': ['fast-food'] },
          ...(from ? { pickStarts: { 'five-percent': from } } : {}),
        },
        then,
      )
      const both = { 'five-percent': ['fast-food', 'movie-theaters'] }
      return saved(one, { [input]: both }, then).cards[0]
    }
    const days = (card: ReturnType<typeof swap>) =>
      card?.next_chosen?.starts?.['five-percent']
    expect(days(swap('2027-03-26', '2027-03-30', '2027-04-01'))).toBeUndefined()
    expect(days(swap('2027-03-30', '2027-03-31', '2027-04-02'))).toBe(
      '2027-04-02',
    )
    // Without it, or with a day the bank couldn't have meant, it's a new choice.
    for (const from of [undefined, '2027-03-01', '2027-06-01'])
      expect(days(swap('2027-03-26', '2027-03-30', from))).toBe('2027-04-02')
    const april = swap('2027-03-31', '2027-04-02', '2027-04-05', 'picks')
    expect(april?.chosen).toEqual({ period: '2027-Q1', picks: NOW })
    expect(april?.next_chosen).toEqual({
      period: '2027-Q2',
      picks: { ...NEXT, 'five-percent': NOW['five-percent'] },
      starts: { 'five-percent': '2027-04-05', 'two-percent': '2027-04-05' },
    })
  })

  test('a late pick changed once the quarter has begun keeps its day', () => {
    const late = saved(MARCH, { nextPicks: NEXT }, '2027-03-31')
    for (const day of ['2027-04-01', '2027-04-04']) {
      const after = saved(late, { picks: NOW }, day)
      expect(counted(after, day), day).toEqual({})
      expect(counted(after, '2027-04-05')).toEqual(NOW)
      expect(counted(after, '2027-03-31')).toEqual(NOW)
      const none = { 'five-percent': [], 'two-percent': [] }
      expect(saved(late, { picks: none }, day)).toEqual(MARCH)
    }
    expect(
      counted(saved(late, { picks: NOW }, '2027-04-05'), '2027-04-05'),
    ).toEqual(NOW)
    const five = { 'five-percent': NEXT['five-percent'] ?? [] }
    const two = { 'two-percent': NOW['two-percent'] ?? [] }
    const half = saved(MARCH, { nextPicks: five }, '2027-03-31')
    const mixed = saved(
      half,
      { picks: { 'five-percent': ['fast-food'], ...two } },
      '2027-04-02',
    )
    expect(counted(mixed, '2027-04-02')).toEqual(two)
    expect(counted(mixed, '2027-04-05')).toEqual({
      'five-percent': ['fast-food'],
      ...two,
    })
  })

  test('picks saved once the quarter has begun count at once', () => {
    for (const wallet of [cash(), MARCH])
      for (const day of ['2027-04-01', '2027-04-04', '2027-06-30']) {
        const after = saved(wallet, { picks: NOW }, day)
        expect(counted(after, day), day).toEqual(NOW)
        expect(after.cards[0]?.chosen).toEqual({
          period: '2027-Q2',
          picks: NOW,
        })
      }
  })

  test('a late start skips weekends, New Year’s Day and July 4', () => {
    const starts = (today: string) =>
      saved(cash(), { nextPicks: NEXT }, today).cards[0]?.next_chosen?.starts?.[
        'five-percent'
      ]
    expect(starts('2026-12-30')).toBe('2027-01-05')
    expect(starts('2026-12-31')).toBe('2027-01-06')
    expect(starts('2028-06-30')).toBe('2028-07-06')
  })

  test('a holiday on a Sunday closes the Monday after, one on a Saturday no Friday', () => {
    expect(businessDaysAfter('2027-06-29', 3)).toBe('2027-07-02')
    expect(businessDaysAfter('2027-06-30', 3)).toBe('2027-07-06')
    expect(businessDaysAfter('2033-12-30', 3)).toBe('2034-01-05')
    expect(businessDaysAfter('2026-06-30', 3)).toBe('2026-07-03')
    expect(businessDaysAfter('2027-12-28', 3)).toBe('2027-12-31')
  })

  test('for the quarter after next, they keep the ones in use now', () => {
    const wallet = cash({
      chosen: { period: '2027-Q1', picks: NOW },
      next_chosen: { period: '2027-Q2', picks: NEXT },
    })
    const july = { 'five-percent': ['fast-food'] }
    const after = saved(wallet, { nextPicks: july }, '2027-05-20')
    expect(counted(after, '2027-06-30')).toEqual(NEXT)
    expect(counted(after, '2027-07-01')).toEqual(july)
  })

  test('a save keeps the picks last quarter’s purchases need', () => {
    const two = cash({
      chosen: { period: '2027-Q1', picks: NOW },
      next_chosen: { period: '2027-Q2', picks: NEXT },
    })
    const five = { 'five-percent': ['fast-food'] }
    const fourth = saved(two, { nextPicks: five }, '2027-08-20')
    expect(counted(fourth, '2027-06-20')).toEqual(NEXT)
    expect(counted(fourth, '2027-10-01')).toEqual(five)
    const third = saved(two, { picks: five }, '2027-07-10')
    expect(counted(third, '2027-06-20')).toEqual(NEXT)
    expect(counted(third, '2027-07-10')).toEqual(five)
    const second = saved(two, { picks: five }, '2027-04-10')
    expect(counted(second, '2027-03-20')).toEqual(NOW)
    expect(counted(second, '2027-04-10')).toEqual({ ...NEXT, ...five })
    expect(walletOn(catalog, second, '2027-07-01').cards[0]?.chosen).toEqual({
      period: '2027-Q2',
      picks: { ...NEXT, ...five },
    })
  })

  test('clearing this quarter’s picks brings back no older ones', () => {
    const none = { 'five-percent': [], 'two-percent': [] }
    for (const day of ['2027-04-10', '2027-07-10']) {
      const two = cash({
        chosen: { period: '2027-Q1', picks: NOW },
        next_chosen: { period: '2027-Q2', picks: NEXT },
      })
      expect(saved(two, { picks: none }, day)).toEqual(cash())
    }
  })

  test('replace a set whose quarter was missed', () => {
    const wallet = cash({
      next_chosen: {
        period: '2027-Q1',
        picks: NEXT,
        starts: { 'two-percent': '2027-01-05' },
      },
    })
    const july = { 'five-percent': ['fast-food'] }
    const after = saved(wallet, { nextPicks: july }, '2027-05-20')
    expect(after.cards[0]?.next_chosen).toEqual({
      period: '2027-Q3',
      picks: july,
    })
  })

  test('a page left open past midnight files nothing', () => {
    expect(refused(MARCH, { nextPicks: NEXT }, '2027-03-31')).toBe(false)
    expect(refused(MARCH, { nextPicks: NEXT }, '2027-04-01')).toBe(true)
  })

  test('beside this quarter’s picks in one change', () => {
    const after = saved(cash(), { picks: NOW, nextPicks: NEXT }, '2027-03-14')
    expect(counted(after, '2027-03-14')).toEqual(NOW)
    expect(counted(after, '2027-04-01')).toEqual(NEXT)
  })

  test('on a card opened partway through a quarter', () => {
    const add = (today: string, input: Omit<CardInput, 'id'>) =>
      addToWallet(catalog, null, { id: ID, opened: today, ...input }, today)
    const early = add('2027-05-10', { picks: NOW })
    if (!early.ok) throw new Error(early.error)
    expect(counted(early.wallet, '2027-05-10')).toEqual(NOW)
    expect(add('2027-05-10', { nextPicks: NEXT }).ok).toBe(false)
    const open = add('2027-05-20', { nextPicks: NEXT })
    if (!open.ok) throw new Error(open.error)
    expect(counted(open.wallet, '2027-05-20')).toEqual({})
    expect(counted(open.wallet, '2027-07-01')).toEqual(NEXT)
  })

  test.each<[string, string, Picks]>([
    ['an option it doesn’t list', ID, { 'five-percent': ['restaurants'] }],
    [
      'too many',
      ID,
      { 'five-percent': ['fast-food', 'cell-phone', 'gyms-fitness'] },
    ],
    ['a choice it doesn’t have', ID, { 'three-percent': ['fast-food'] }],
    ['a card with no window', 'citi-custom-cash', { 'top-category': [] }],
    ['a card with no picks', 'citi-double-cash', {}],
  ])('are refused for %s', (_name, id, nextPicks) => {
    const change = addToWallet(catalog, null, { id, nextPicks }, '2027-03-14')
    expect(change.ok).toBe(false)
  })
})

describe('only the date passed in decides', () => {
  const zone = process.env.TZ
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })

  test('in every time zone', () => {
    const wallet = cash({
      chosen: { period: '2028-Q1', picks: NOW },
      next_chosen: { period: '2028-Q2', picks: NEXT },
    })
    for (const tz of ['Pacific/Kiritimati', 'UTC', 'Pacific/Pago_Pago']) {
      process.env.TZ = tz
      expect(counted(wallet, '2028-03-31')).toEqual(NOW)
      expect(counted(wallet, '2028-04-01')).toEqual(NEXT)
      expect(
        saved(cash(), { nextPicks: NEXT }, '2028-03-30').cards[0]?.next_chosen
          ?.starts?.['five-percent'],
      ).toBe('2028-04-04')
    }
  })
})

test('a card set up at its best for an answer has nothing picked ahead', () => {
  const held = idealHolding(CASH, '2027-04-01', NOW)
  expect(heldOn(CASH, held, '2027-04-01')).toBe(held)
})
