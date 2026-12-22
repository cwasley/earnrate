import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { bonusPlan } from '../../src/engine/day-one-bonus.ts'
import { offerLine } from '../../src/engine/held-text.ts'
import { offerHistory, offerRecords } from '../../src/engine/offer-history.ts'
import {
  addToWallet,
  updateInWallet,
  type CardInput,
  type WalletChange,
} from '../../src/engine/wallet-change.ts'
import type { Card } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { ChangesFileSchema } from '../../src/schema/changes.ts'
import type { Wallet, WalletCard } from '../../src/schema/wallet.ts'

const goldenTest = test
const TODAY = '2026-12-22'
const catalog = await loadCatalog()

const bonusOf = (change: WalletChange) => {
  if (!change.ok) throw new Error(change.error)
  return change.wallet.cards[0]?.bonus
}

const add = (
  id: string,
  bonus: NonNullable<CardInput['bonus']>,
  from: Catalog = catalog,
) => addToWallet(from, null, { id, bonus }, TODAY)

const walletWith = (id: string, bonus?: WalletCard['bonus']): Wallet => {
  const added = addToWallet(catalog, null, { id }, TODAY)
  if (!added.ok) throw new Error(added.error)
  return {
    ...added.wallet,
    cards: added.wallet.cards.map((c) => ({
      ...c,
      ...(bonus ? { bonus } : {}),
    })),
  }
}

const update = (
  id: string,
  saved: WalletCard['bonus'],
  bonus: NonNullable<CardInput['bonus']>,
  from: Catalog = catalog,
) => updateInWallet(from, walletWith(id, saved), { id, bonus }, TODAY)

const cardIn = (from: Catalog, id: string): Card => {
  const card = from.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}

const ID = 'chase-sapphire-preferred'

// One real card with its own offer and change record.
function withRecord(
  offer: Card['welcome_offer'],
  releases: { date: string; changes: object[] }[],
): Catalog {
  const parsed =
    releases.length === 0
      ? []
      : ChangesFileSchema.parse(
          releases.map((r) => ({
            version: r.date.replaceAll('-', '.'),
            date: r.date,
            changes: r.changes.map((c) => ({ card: ID, ...c })),
          })),
        )
  return {
    ...catalog,
    cards: catalog.cards.map((c) =>
      c.id === ID ? { ...c, welcome_offer: offer } : c,
    ),
    offerRecords: offerRecords(parsed),
  }
}

const start = (date: string) => ({
  date,
  changes: [{ cause: 'addition', summary: 'A new card.' }],
})
const issuer = (was: object | null, now: object | null, extra = {}) => ({
  cause: 'issuer',
  field: 'welcome_offer',
  was,
  now,
  source: 'https://example.com/card',
  ...extra,
})

const OLD = { points: 100000, spend: 6000, months: 6 }
const NEW = { points: 60000, spend: 4000, months: 3 }

describe('a welcome bonus is saved at the offer public the day the account opened', () => {
  goldenTest('Southwest Plus opened December 10, before its cut', () => {
    expect(
      bonusOf(
        update('chase-southwest-plus', undefined, { opened: '2026-12-10' }),
      ),
    ).toEqual({
      opened: '2026-12-10',
      spent: 0,
      spend: 1000,
      by: '2027-03-10',
      points: 80000,
    })
  })

  goldenTest(
    'AAdvantage Executive opened October 30 needs $15,000 in 5 months',
    () => {
      expect(
        bonusOf(
          update('citi-aadvantage-executive', undefined, {
            opened: '2026-10-30',
          }),
        ),
      ).toEqual({
        opened: '2026-10-30',
        spent: 0,
        spend: 15000,
        by: '2027-03-30',
        points: 125000,
      })
    },
  )

  goldenTest.each([
    ['2026-10-30', 50000],
    ['2026-10-31', 80000],
    ['2026-12-20', 80000],
    ['2026-12-21', 50000],
  ])(
    'Southwest Plus opened %s, on a side of a change, is %i points',
    (opened, points) => {
      expect(bonusOf(add('chase-southwest-plus', { opened }))).toMatchObject({
        points,
        spend: 1000,
      })
    },
  )

  goldenTest("an earlier Atmos offer keeps its bank's 90 days", () => {
    expect(
      bonusOf(
        add('bank-of-america-atmos-rewards-ascent', { opened: '2026-10-28' }),
      ),
    ).toMatchObject({ points: 50000, spend: 1500, by: '2027-01-26' })
  })

  goldenTest(
    'every recorded offer saves its own terms on its first and last day',
    () => {
      for (const card of catalog.cards)
        for (const p of offerHistory(catalog, card, TODAY)?.periods ?? [])
          for (const opened of [p.from, p.current ? TODAY : p.to]) {
            if (opened > TODAY) continue
            const saved = bonusOf(add(card.id, { opened }))
            expect
              .soft(
                [saved?.points ?? null, saved?.dollars ?? null, saved?.spend],
                `${card.id} opened ${opened}`,
              )
              .toEqual([p.points, p.dollars, p.spend])
          }
    },
  )
})

describe('which offer a day had', () => {
  test('a corrected record stands for the whole period', () => {
    const right = { ...NEW, spend: 5000 }
    const corrected = withRecord(right, [
      {
        date: '2026-12-01',
        changes: [
          {
            cause: 'correction',
            field: 'welcome_offer',
            was: NEW,
            now: right,
            summary: 'The spending needed was wrong.',
          },
        ],
      },
      start('2026-10-01'),
    ])
    expect(bonusOf(add(ID, { opened: '2026-10-15' }, corrected))).toMatchObject(
      { points: 60000, spend: 5000, by: '2027-01-15' },
    )
  })

  test("a card with no history, or opened before its first record, keeps the card file's offer", () => {
    const terms = { points: 60000, spend: 4000 }
    expect(
      bonusOf(add(ID, { opened: '2026-11-15' }, withRecord(NEW, []))),
    ).toMatchObject({ ...terms, by: '2027-02-15' })
    const changed = withRecord(NEW, [
      { date: '2026-12-01', changes: [issuer(OLD, NEW)] },
      start('2026-10-01'),
    ])
    expect(bonusOf(add(ID, { opened: '2026-09-30' }, changed))).toMatchObject({
      ...terms,
      by: '2026-12-30',
    })
  })

  const gone = withRecord(undefined, [
    { date: '2026-12-01', changes: [issuer(OLD, null)] },
    start('2026-10-01'),
  ])

  test('a card with no offer now saves the one it had then', () => {
    expect(bonusOf(add(ID, { opened: '2026-11-30' }, gone))).toEqual({
      opened: '2026-11-30',
      spent: 0,
      spend: 6000,
      by: '2027-05-30',
      points: 100000,
    })
    expect(add(ID, { opened: '2026-12-01' }, gone)).toMatchObject({
      ok: false,
      error: /Without a published welcome offer/,
    })
  })

  const ended = withRecord({ ...NEW, valid_to: '2026-12-10' }, [
    start('2026-10-01'),
  ])

  test('an ended offer counts through its last day and not after', () => {
    expect(bonusOf(add(ID, { opened: '2026-12-10' }, ended))).toMatchObject({
      points: 60000,
      spend: 4000,
      by: '2027-03-10',
    })
    expect(add(ID, { opened: '2026-12-11' }, ended)).toMatchObject({
      ok: false,
      error: /Without a published welcome offer/,
    })
    const own = { opened: '2026-12-11', spend: 500, by: '2027-02-01' }
    expect(bonusOf(add(ID, { ...own, points: 9000 }, ended))).toEqual({
      ...own,
      spent: 0,
      points: 9000,
    })
  })

  test('an "up to" offer then is never taken as the person\'s own reward', () => {
    const plan = (offer: object, was: object) =>
      bonusPlan({
        catalog: withRecord(offer as Card['welcome_offer'], [
          { date: '2026-12-01', changes: [issuer(was, offer)] },
          start('2026-10-01'),
        ]),
        wallet: { version: 1, valuations: {}, memberships: [], cards: [] },
        id: ID,
        today: TODAY,
        terms: { opened: '2026-11-15' },
        spending: { lines: [], typical: true },
      })
    expect(plan(NEW, { ...OLD, varies: true }).reward).toBeNull()
    expect(plan({ ...NEW, varies: true }, OLD)).toMatchObject({
      reward: { points: 100000 },
      status: { spend: 6000, deadline: '2027-05-15' },
    })
  })
})

describe('terms already typed or saved', () => {
  const executive = 'citi-aadvantage-executive'
  const opened = '2026-10-30'

  test("each term typed is kept, the rest are that day's offer's", () => {
    const day = { spend: 15000, by: '2027-03-30', points: 125000 }
    for (const typed of [
      { spend: 12000 },
      { by: '2027-02-28' },
      { points: 90000 },
      { spend: 12000, by: '2027-02-28', points: 90000 },
    ])
      expect(bonusOf(add(executive, { opened, ...typed }))).toEqual({
        opened,
        spent: 0,
        ...day,
        ...typed,
      })
  })

  const earlier = {
    opened,
    spent: 500,
    spend: 8000,
    by: '2027-01-30',
    points: 80000,
  }

  test('a bonus saved before is not rewritten by an update', () => {
    expect(bonusOf(update(executive, earlier, { opened, spent: 900 }))).toEqual(
      { ...earlier, spent: 900 },
    )
  })

  test("correcting the date keeps the saved terms, and the deadline follows that offer's window", () => {
    const saved = {
      opened,
      spent: 500,
      spend: 15000,
      by: '2027-03-30',
      points: 125000,
    }
    const date = '2026-11-05'
    expect(
      bonusOf(update(executive, saved, { opened: date, keepTerms: true })),
    ).toEqual({ ...saved, opened: date, by: '2027-04-05' })
    expect(
      bonusOf(update(executive, earlier, { opened: date, keepTerms: true })),
    ).toEqual({ ...earlier, opened: date, by: '2027-02-05' })
    const custom = { ...saved, by: '2027-02-28' }
    expect(
      bonusOf(update(executive, custom, { opened: date, keepTerms: true })),
    ).toEqual({ ...custom, opened: date })
  })

  test("a new date alone takes the new day's offer whole", () => {
    expect(
      bonusOf(update(executive, earlier, { opened: '2026-10-31' })),
    ).toEqual({
      opened: '2026-10-31',
      spent: 500,
      spend: 15000,
      by: '2027-03-31',
      points: 125000,
    })
  })
})

describe('the offer Settings shows beside the opening date', () => {
  const line = (id: string, opened?: string, from: Catalog = catalog) =>
    offerLine(from, cardIn(from, id), TODAY, opened)

  goldenTest('is the one that date saves', () => {
    expect(line('citi-aadvantage-executive', '2026-10-30')).toMatch(
      /125,000 .* \$15,000 in purchases within 5 months/,
    )
    expect(line('chase-southwest-plus', '2026-12-10')).toContain('80,000')
    expect(line('bank-of-america-atmos-rewards-ascent', '2026-10-28')).toMatch(
      /50,000 .* \$1,500 in purchases within 90 days/,
    )
  })

  test("is today's with no date, a half-typed one or one before the record", () => {
    for (const id of ['chase-southwest-plus', 'citi-aadvantage-executive']) {
      expect(line(id, '')).toBe(line(id))
      expect(line(id, '2026-1')).toBe(line(id))
      expect(line(id, '2020-05-01')).toBe(line(id))
    }
  })

  test('is left out for a day with no offer', () => {
    const ended = withRecord({ ...NEW, valid_to: '2026-12-10' }, [
      start('2026-10-01'),
    ])
    expect(line(ID, '2026-12-10', ended)).toContain('60,000')
    expect(line(ID, '2026-12-11', ended)).toBe('')
  })
})
