import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { addMonths, offerDeadline } from '../../src/engine/bonus.ts'
import { bonusPlan } from '../../src/engine/day-one-bonus.ts'
import { offerLine } from '../../src/engine/held-text.ts'
import { offerHistory, offerRecords } from '../../src/engine/offer-history.ts'
import { addDays } from '../../src/engine/periods.ts'
import { money } from '../../src/engine/text.ts'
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
  today = TODAY,
) => addToWallet(from, null, { id, bonus }, today)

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

const EARLIER = { points: 100000, spend: 6000, months: 6 }
const EASIER = { points: 60000, spend: 4000, months: 3 }
const ENDED = {
  points: 90000,
  spend: 3000,
  months: 6,
  valid_to: '2027-01-13',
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

const withOffer = (id: string, offer: Card['welcome_offer']): Catalog => ({
  ...catalog,
  cards: catalog.cards.map((c) =>
    c.id === id ? { ...c, welcome_offer: offer } : c,
  ),
  offerRecords: [{ card: id, from: '2026-10-01' }],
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
      const today =
        [TODAY, ...(catalog.offerRecords ?? []).map((r) => r.from)]
          .toSorted()
          .at(-1) ?? TODAY
      for (const card of catalog.cards)
        for (const p of offerHistory(catalog, card, today)?.periods ?? [])
          for (const opened of [p.from, p.current ? today : p.to]) {
            if (opened > today) continue
            const saved = bonusOf(add(card.id, { opened }, catalog, today))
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

describe('an account opened after a dated offer ended', () => {
  // Offers pinned here, so a later data release can't change the cases.
  goldenTest.each([
    [
      'onepay-cashrewards-mastercard',
      { dollars: 35, spend: 0, months: 1, valid_to: '2026-12-31' },
      '2027-01-01',
    ],
    [
      'navy-federal-more-rewards-amex',
      { points: 20000, spend: 2000, months: 3, valid_to: '2027-01-03' },
      '2027-01-04',
    ],
    [
      'amex-hilton-honors-surpass',
      { points: 130000, spend: 3000, months: 6, valid_to: '2027-01-13' },
      '2027-01-14',
    ],
    [
      'verizon-visa-card',
      { dollars: 150, spend: 0, months: 3, valid_to: '2027-01-13' },
      '2027-01-14',
    ],
  ])('%s is saved at that offer the day after', (id, offer, opened) => {
    const from = withOffer(id, offer)
    const { valid_to: _, months: __, ...terms } = offer
    const by = offerDeadline(from, cardIn(from, id), opened)
    expect(bonusOf(add(id, { opened }, from, opened))).toEqual({
      opened,
      spent: 0,
      by,
      ...terms,
    })
    expect(offerLine(from, cardIn(from, id), opened, opened)).toContain(
      'dollars' in offer
        ? money(offer.dollars)
        : offer.points.toLocaleString('en-US'),
    )
  })

  test('holds for every dated offer on file', () => {
    for (const card of catalog.cards) {
      const offer = card.welcome_offer
      if (offer?.valid_to === undefined) continue
      const opened = addDays(offer.valid_to, 1)
      expect
        .soft(bonusOf(add(card.id, { opened }, catalog, opened)), card.id)
        .toMatchObject({
          spend: offer.spend,
          by: offerDeadline(catalog, card, opened),
          ...(offer.points === undefined ? {} : { points: offer.points }),
          ...(offer.dollars === undefined ? {} : { dollars: offer.dollars }),
        })
    }
  })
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

  test('an ended offer still counts for an account opened after its last day', () => {
    for (const [opened, by] of [
      ['2026-12-10', '2027-03-10'],
      ['2026-12-11', '2027-03-11'],
      ['2026-12-22', '2027-03-22'],
    ] as const)
      expect(bonusOf(add(ID, { opened }, ended))).toEqual({
        opened,
        spent: 0,
        points: 60000,
        spend: 4000,
        by,
      })
    const own = { opened: '2026-12-11', spend: 500, by: '2027-02-01' }
    expect(bonusOf(add(ID, { ...own, points: 9000 }, ended))).toEqual({
      ...own,
      spent: 0,
      points: 9000,
    })
  })

  test('a day between an earlier offer and the ended one has none', () => {
    const gap = withRecord({ ...NEW, valid_to: '2026-12-10' }, [
      { date: '2026-12-01', changes: [issuer(null, NEW)] },
      { date: '2026-11-01', changes: [issuer(OLD, null)] },
      start('2026-10-01'),
    ])
    expect(bonusOf(add(ID, { opened: '2026-10-31' }, gap))).toMatchObject({
      points: 100000,
    })
    expect(add(ID, { opened: '2026-11-15' }, gap)).toMatchObject({
      ok: false,
      error: /Without a published welcome offer/,
    })
    expect(bonusOf(add(ID, { opened: '2026-12-11' }, gap))).toMatchObject({
      points: 60000,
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

  const correct = (
    saved: WalletCard['bonus'],
    date: string,
    from: Catalog = catalog,
    id = executive,
  ) => update(id, saved, { opened: date, keepTerms: true }, from)

  const october = {
    opened,
    spent: 500,
    spend: 15000,
    by: '2027-03-30',
    points: 125000,
  }
  goldenTest(
    "correcting the date across a change takes the new day's offer whole, both ways, and keeps the spending",
    () => {
      const [first, second] = ['2026-10-30', '2026-12-22'].map((day) =>
        bonusOf(add(executive, { opened: day, spent: 750 })),
      )
      expect(first).toMatchObject({ spend: 15000, by: '2027-03-30' })
      expect(second?.spend).not.toBe(15000)
      expect(bonusOf(correct(first, '2026-12-22'))).toEqual(second)
      expect(bonusOf(correct(second, '2026-10-30'))).toEqual(first)
    },
  )

  test('correcting the date under one offer moves only the deadline', () => {
    expect(bonusOf(correct(october, '2026-10-31'))).toEqual({
      ...october,
      opened: '2026-10-31',
      by: '2027-03-31',
    })
  })

  test('correcting the date never leaves a bonus marked reached short of its spending', () => {
    const reached = {
      opened: '2026-12-01',
      spent: 8000,
      spend: 8000,
      by: '2027-03-01',
      points: 80000,
      met: '2026-12',
    }
    expect(correct(reached, opened)).toMatchObject({
      ok: false,
      error: /conflict with the month the bonus spending was reached/,
    })
  })

  test("correcting the date keeps saved terms that differ from that day's offer, and the deadline follows its window", () => {
    const date = '2026-12-22'
    expect(bonusOf(correct(earlier, date))).toEqual({
      ...earlier,
      opened: date,
      by: '2027-03-22',
    })
    expect(bonusOf(correct({ ...october, spend: 12000 }, date))).toEqual({
      ...october,
      spend: 12000,
      opened: date,
      by: '2027-05-22',
    })
    expect(bonusOf(correct({ ...october, points: 90000 }, date))).toEqual({
      ...october,
      points: 90000,
      opened: date,
      by: '2027-05-22',
    })
    const ownDeadline = { ...october, by: '2027-02-28' }
    expect(bonusOf(correct(ownDeadline, date))).toEqual({
      ...ownDeadline,
      opened: date,
    })
  })

  test('correcting the date to a day with no offer keeps the saved terms', () => {
    const none = withRecord(undefined, [
      { date: '2026-12-01', changes: [issuer(OLD, null)] },
      start('2026-10-01'),
    ])
    const saved = bonusOf(add(ID, { opened: '2026-11-30', spent: 40 }, none))
    expect(bonusOf(correct(saved, '2026-12-05', none, ID))).toEqual({
      ...saved,
      opened: '2026-12-05',
      by: '2027-06-05',
    })
  })

  test.each([
    {
      name: 'an offer since withdrawn, there and back',
      saveWith: 'after',
      days: ['2026-11-20', '2027-01-05', '2026-11-20'],
      now: undefined,
      changes: [['2026-12-01', EARLIER, null]],
    },
    {
      name: 'across days with no offer',
      saveWith: 'after',
      days: ['2026-11-20', '2026-12-10', '2026-12-25'],
      now: EARLIER,
      changes: [
        ['2026-12-20', null, EARLIER],
        ['2026-12-01', EASIER, null],
      ],
    },
    {
      name: 'an ended offer dropped after it was saved',
      saveWith: 'before',
      days: ['2027-01-20', '2027-01-05'],
      now: undefined,
      changes: [['2027-01-14', ENDED, null]],
    },
    {
      name: 'an ended offer replaced after it was saved',
      saveWith: 'before',
      days: ['2027-01-20', '2027-01-25'],
      now: EARLIER,
      changes: [['2027-01-14', ENDED, EARLIER]],
    },
  ] as const)(
    'correcting the date saves what that day would have: $name',
    ({ saveWith, days, now, changes }) => {
      const later = '2027-02-28'
      const after = withRecord(now, [
        ...changes.map(([date, was, next]) => ({
          date,
          changes: [issuer(was, next)],
        })),
        start('2026-10-01'),
      ])
      const before = withRecord(ENDED, [start('2026-10-01')])
      const [first, ...corrections] = days
      const saved = add(
        ID,
        { opened: first },
        saveWith === 'before' ? before : after,
        later,
      )
      if (!saved.ok) throw new Error(saved.error)
      let wallet = saved.wallet
      let last: string = first
      for (const opened of corrections) {
        const change = updateInWallet(
          after,
          wallet,
          { id: ID, bonus: { opened, keepTerms: true } },
          later,
        )
        if (!change.ok) throw new Error(change.error)
        wallet = change.wallet
        last = opened
      }
      expect(wallet.cards[0]?.bonus).toEqual(
        bonusOf(add(ID, { opened: last }, after, later)),
      )
    },
  )

  goldenTest.each([
    ['months', '2026-12-05', '2027-03-05', '2026-12-08', '2027-03-08'],
    ['clamped months', '2026-11-30', '2027-02-28', '2026-11-28', '2027-02-28'],
    ['days', '2026-12-05', '2027-04-14', '2026-12-08', '2027-04-17'],
  ])(
    "a new date alone keeps the person's own offer, its deadline moved by the same %s",
    (_, from, by, date, moved) => {
      const own = { spent: 120, spend: 500, dollars: 150 }
      expect(
        bonusOf(
          update(
            'citi-double-cash',
            { opened: from, by, ...own },
            { opened: date },
          ),
        ),
      ).toEqual({ opened: date, by: moved, ...own })
    },
  )

  test('a new date with new terms still fills the rest from the offer', () => {
    expect(
      bonusOf(
        update(
          executive,
          { ...earlier, points: 90000 },
          { opened: '2026-10-31', spend: 12000 },
        ),
      ),
    ).toMatchObject({ spend: 12000, by: '2027-03-31', points: 125000 })
  })

  test("a new date alone takes the new day's offer whole over another public offer", () => {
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
    const gone = withRecord(undefined, [
      { date: '2026-12-01', changes: [issuer(OLD, null)] },
      start('2026-10-01'),
    ])
    expect(line(ID, '2026-11-30', gone)).toContain('100,000')
    expect(line(ID, '2026-12-01', gone)).toBe('')
  })

  const savedLine = (id: string, bonus: WalletCard['bonus']) =>
    offerLine(catalog, cardIn(catalog, id), TODAY, bonus?.opened, bonus)

  goldenTest('is the saved one for a bonus saved at a later offer', () => {
    const id = 'citi-aadvantage-executive'
    const bonus = {
      opened: '2026-10-30',
      spent: 500,
      spend: 8000,
      by: '2027-01-30',
      points: 80000,
    }
    expect(savedLine(id, bonus)).toMatch(
      /^Published offer: 80,000 .* \$8,000 in purchases within 3 months\.$/,
    )
    expect(bonusOf(update(id, bonus, { opened: bonus.opened }))).toEqual(bonus)
  })

  test("is the current offer's for a saved bonus with no terms", () => {
    for (const id of ['chase-southwest-plus', 'citi-aadvantage-executive'])
      expect(savedLine(id, { opened: '2026-10-30', spent: 0 })).toBe(line(id))
  })

  test('never calls terms no offer had a published offer', () => {
    const id = 'citi-aadvantage-executive'
    const saved = bonusOf(add(id, { opened: '2026-10-30' }))
    if (!saved) throw new Error(id)
    expect(savedLine(id, saved)).not.toBe('')
    for (const own of [
      { spend: 12000 },
      { points: 90000 },
      { by: '2027-02-28' },
    ])
      expect(savedLine(id, { ...saved, ...own })).toBe('')
  })

  test('matches what is saved, before and after saving, for every card and day', () => {
    const today = '2027-02-01'
    const sample = Array.from({ length: 13 }, (_, i) =>
      addDays('2026-10-20', i * 8),
    )
    let compared = 0
    for (const card of catalog.cards) {
      const edges = (offerHistory(catalog, card, today)?.periods ?? []).flatMap(
        (p) => [addDays(p.from, -1), p.from, p.to, addDays(p.to, 1)],
      )
      const ends = card.welcome_offer?.valid_to
      const days = new Set([
        ...sample,
        ...edges,
        ...(ends === undefined ? [] : [ends, addDays(ends, 1)]),
      ])
      for (const opened of days) {
        if (opened > today) continue
        const at = `${card.id} opened ${opened}`
        const shown = offerLine(catalog, card, today, opened)
        const change = add(card.id, { opened }, catalog, today)
        if (!change.ok) {
          expect.soft(shown, at).toBe('')
          continue
        }
        const saved = bonusOf(change)
        expect
          .soft(offerLine(catalog, card, today, opened, saved), at)
          .toBe(shown)
        const reward =
          saved?.points === undefined
            ? money(saved?.dollars ?? 0)
            : saved.points.toLocaleString('en-US')
        expect.soft(shown, at).toContain(`${reward} `)
        expect
          .soft(shown, at)
          .toContain(
            saved?.spend === 0
              ? 'no minimum spend'
              : `after ${money(saved?.spend ?? -1)} in purchases`,
          )
        const [, n, unit] = /within (\d+) (month|day)/.exec(shown) ?? []
        if (n !== undefined)
          expect
            .soft(
              unit === 'day'
                ? addDays(opened, Number(n))
                : addMonths(opened, Number(n)),
              at,
            )
            .toBe(saved?.by)
        compared += 1
      }
    }
    expect(compared).toBeGreaterThan(catalog.cards.length)
  })
})
