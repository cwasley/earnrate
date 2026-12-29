import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { checklist, checklistRows } from '../src/engine/checklist.ts'
import { dayOne, enrollmentReview } from '../src/engine/day-one.ts'
import type { OfferDays } from '../src/schema/perks.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
const today = '2026-12-15'
const gold = 'amex-gold'
const platinum = 'amex-platinum'
const wallet = (id = gold, fields: object = {}) =>
  WalletSchema.parse({ cards: [{ id, added: today, ...fields }] })

test('public setup and usage questions retain their exact serialized form', () => {
  const items = checklist(catalog, wallet(), today).filter(
    (item) => item.kind === 'enroll',
  )
  expect(JSON.stringify(items)).toBe(
    JSON.stringify([
      {
        kind: 'enroll',
        cardId: gold,
        ref: 'uber-cash',
        text: "Do you use American Express Gold Card's Uber credit? Once you say you do, it counts against the annual fee.",
        due: null,
      },
      {
        kind: 'enroll',
        cardId: gold,
        ref: 'dunkin,dining,resy',
        text: "Enroll in American Express Gold Card's Dunkin', Resy, Grubhub, Buffalo Wild Wings, Five Guys, The Cheesecake Factory and Wonder credits with American Express, then mark them enrolled.",
        due: null,
      },
    ]),
  )
})

test('only issuer setup and listed setup carry IDs, including alongside usage and nights', () => {
  const rows = (id: string) =>
    checklistRows(catalog, wallet(id), today).filter((i) => i.kind === 'enroll')
  expect(rows(gold).map((i) => i.row.setupIds)).toEqual([
    undefined,
    ['dunkin', 'dining', 'resy'],
  ])
  expect(
    rows(platinum).find((i) => i.ref === 'airline-fee')?.row.setupIds,
  ).toEqual(['airline-fee'])
  expect(rows(platinum).flatMap((i) => i.row.setupIds ?? [])).not.toContain(
    'hotel',
  )
  const mixed = rows('chase-ihg-one-rewards-premier')
  expect(
    mixed.find((i) => i.row.title.includes('free night'))?.row,
  ).toMatchObject({ button: 'Answer' })
  expect(mixed.flatMap((i) => i.row.setupIds ?? [])).toEqual([
    'instacart',
    'united-travelbank',
  ])
})

test('preview has the held ceiling and no saved decisions or mutations', () => {
  const before = structuredClone(catalog)
  const preview = dayOne(catalog, null, gold, today)
  expect(catalog).toEqual(before)
  const held = dayOne(catalog, wallet(), gold, today)
  expect(preview).toMatchObject({
    yearly: 424,
    progress: { done: 0, total: 5 },
    pendingIds: held.pendingIds,
  })
  expect(held.yearly).toBe(424)
  expect(held.pendingIds).toHaveLength(4)
  expect(held.tiles.find((t) => t.id === 'resy')).toMatchObject({
    usOnly: true,
    setup: { verb: 'enroll' },
  })
})

test('an interrupted review preserves unanswered items before decisions and never redeems on enrollment', () => {
  const partial = wallet(gold, {
    enrolled: ['resy'],
    skipped_credits: ['dining'],
    bonus: { opened: today },
  })
  const result = dayOne(catalog, partial, gold, today)
  expect(result).toMatchObject({
    pendingIds: ['uber-cash', 'dunkin'],
    progress: { done: 3, total: 5 },
    yearly: 424,
  })
  expect(result.tiles.slice(0, 2).map((t) => t.answer)).toEqual([null, null])
  expect(result.tiles.find((t) => t.id === 'resy')).toMatchObject({
    answer: 'enrolled',
    used: 0,
  })
  expect(result.tiles.find((t) => t.id === 'dining')?.answer).toBe('skipped')
})

test('December checkout balance and listed restrictions stay visible', () => {
  const { tiles } = dayOne(catalog, null, platinum, today)
  const uber = tiles.find((t) => t.id === 'uber-cash')
  expect(uber?.sharedBalance).toContain('any Amex card')
  expect(uber).toMatchObject({
    periodAmount: 35,
    yearly: 200,
    setup: null,
  })
  const airline = tiles.find((t) => t.id === 'airline-fee')
  expect(airline?.listedLimit).toContain('annual fee')
  expect(airline?.where).toContain('one airline')
  expect(airline?.action).toBe('Set up')
})

test('paid trial and final payout are shown until expiration', () => {
  const id = 'chase-ink-business-cash'
  const { tiles } = dayOne(catalog, null, id, '2027-12-31')
  expect(tiles[0]?.note).toContain('$99')
  expect(tiles).toMatchObject([
    {
      yearly: 20,
      paidMembership: 'Instacart+',
      setup: { with: 'Instacart+' },
    },
  ])
  expect(dayOne(catalog, null, id, '2028-01-01').tiles).toEqual([])
})

test('a welcome offer counts through its last day and a saved bonus still counts afterward', () => {
  const id = 'amex-hilton-honors'
  const card = catalog.cards.find((c) => c.id === id)
  if (!card?.welcome_offer) throw new Error('Expected a welcome offer')
  const dated = {
    ...catalog,
    cards: [
      {
        ...card,
        welcome_offer: { ...card.welcome_offer, valid_to: '2027-01-13' },
      },
    ],
  }
  expect(dayOne(dated, null, id, '2027-01-13').progress).toEqual({
    done: 0,
    total: 1,
  })
  expect(dayOne(dated, null, id, '2027-01-14').progress).toEqual({
    done: 0,
    total: 0,
  })
  const held = wallet(id, { bonus: { opened: '2027-01-13' } })
  expect(dayOne(dated, held, id, '2027-01-14').progress).toEqual({
    done: 1,
    total: 1,
  })
})

test('nights contribute neither tasks nor dollars and no tasks means zero progress', () => {
  expect(
    dayOne(catalog, null, 'amex-marriott-bonvoy-business', today),
  ).toMatchObject({ yearly: null, tiles: [] })
  expect(
    dayOne(catalog, null, 'alliant-cashback-visa-signature', today),
  ).toMatchObject({ yearly: null, progress: { done: 0, total: 0 } })
})

const review = (
  id: string,
  added: string,
  start: string,
  through: string,
  fields: object = {},
  setupIds?: string[],
) =>
  enrollmentReview(catalog, wallet(id, { added, ...fields }), id, {
    pickerAdded: added,
    today: start,
    through,
    ...(setupIds && { setupIds }),
  })

test('next day includes both horizon edges, only open setup, and no catch-up', () => {
  const tomorrow = '2026-12-16'
  expect(review(gold, today, today, today)).toBeNull()
  expect(review(gold, today, today, tomorrow)).toMatchObject({
    date: tomorrow,
    yearly: 304,
    action: 'Enroll',
  })
  expect(
    review(gold, today, tomorrow, tomorrow, { enrolled: ['resy'] }),
  ).toMatchObject({ yearly: 204 })
  expect(
    review(gold, today, tomorrow, tomorrow, { skipped_credits: ['resy'] }, [
      'resy',
      'uber-cash',
    ]),
  ).toBeNull()
  expect(review(gold, today, '2026-12-17', '2028-01-01')).toBeNull()
  expect(review(gold, '2026-12-31', '2026-12-31', '2027-01-01')?.date).toBe(
    '2027-01-01',
  )
  expect(
    review('chase-ink-business-cash', '2027-12-31', '2027-12-31', '2028-01-01'),
  ).toBeNull()
})

test('wallet presence alone and stale picker records do not qualify', () => {
  for (const pickerAdded of [null, '2026-12-14']) {
    expect(
      enrollmentReview(catalog, wallet(), gold, {
        pickerAdded,
        today,
        through: '2026-12-31',
      }),
    ).toBeNull()
  }
})

test('only yearly setup repeats on the original review anniversary', () => {
  const annual = (start: string, end: string) =>
    review(platinum, '2028-02-28', start, end, {}, [
      'resy',
      'airline-fee',
      'hotel',
    ])
  expect(annual('2028-12-31', '2029-01-01')).toBeNull()
  expect(annual('2029-02-27', '2029-02-28')).toEqual({
    date: '2029-02-28',
    ids: ['airline-fee'],
    yearly: 200,
    action: 'Set up',
  })
  expect(annual('2032-02-28', '2032-02-28')).toBeNull()
  expect(annual('2032-02-29', '2032-02-29')?.date).toBe('2032-02-29')
})

test('tracking a welcome bonus is a step only when it takes a purchase', () => {
  const id = 'verizon-visa-card'
  const url = 'https://example.com/offer'
  const quote = 'make one purchase within 90 days to receive the $150 credit.'
  const offer = { dollars: 150, spend: 0, months: 3 }
  const total = (offer_days: OfferDays[]) => {
    if (!catalog.perks) throw new Error('No perks')
    const from = {
      ...catalog,
      cards: catalog.cards.map((c) =>
        c.id === id
          ? {
              ...c,
              welcome_offer: offer,
              evidence: [{ rule: 'welcome_offer', url, quote }],
            }
          : c,
      ),
      perks: { ...catalog.perks, offer_days },
    }
    const { tiles, progress } = dayOne(from, null, id, today)
    return progress.total - tiles.length
  }
  const entry = { card: id, days: 90, offer, evidence: [{ url, quote }] }
  expect(total([entry])).toBe(1)
  expect(total([{ ...entry, ended: true }])).toBe(0)
  expect(total([])).toBe(0)
})
