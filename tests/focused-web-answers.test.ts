import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { recommend } from '../src/engine/recommend.ts'
import { shortReason } from '../src/engine/short-reason.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { answerReason, walletNotes } from '../site/app/answer-page.ts'

const catalog = await loadCatalog()
const date = '2026-12-15'
const purchase = (merchant: string, amount: number | null = null) => ({
  merchant,
  date,
  amount,
  channel: null,
  country: 'US',
})
const owned = (
  merchant: string,
  cards: unknown[],
  amount: number | null = null,
) =>
  recommend(
    catalog,
    WalletSchema.parse({ cards }),
    purchase(merchant, amount),
    resolvePlace(catalog, merchant, null),
    { travelSites: true },
  )

test.each([
  ['online shopping', 'amex-blue-cash-everyday', 'buy-now-pay-later'],
  ['streaming', 'venmo-credit-card', 'gyms and fitness'],
])(
  'the long %s list is already under Why for all cards and owned cards',
  (merchant, id, detail) => {
    const all = exploreCards(
      catalog,
      { ...purchase(merchant), category: null },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )
    const ours = owned(merchant, [{ id }])
    const card = catalog.cards.find((c) => c.id === id)
    if (!card) throw new Error(id)
    for (const answer of [all, ours]) {
      const entry = answer.ranked.find((r) => r.cardId === id)
      if (!entry) throw new Error(id)
      expect(entry.reasoning.join(' ')).toContain(detail)
      expect(answerReason(catalog, card, entry, date)).toBeNull()
      expect(
        answerReason(catalog, card, { ...entry, reasoning: [] }, date),
      ).toBe(shortReason(catalog, card, entry, date))
    }
  },
)

test('a short list and category choice remain visible', () => {
  const answer = exploreCards(
    catalog,
    { ...purchase('streaming'), category: null },
    { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
  )
  for (const id of ['usbank-cash-plus', 'wells-fargo-autograph']) {
    const card = catalog.cards.find((c) => c.id === id)
    const row = answer.ranked.find((r) => r.cardId === id)
    if (!card || !row) throw new Error(id)
    expect(answerReason(catalog, card, row, date)).toBe(
      shortReason(catalog, card, row, date),
    )
  }
})

const bonus = { opened: '2026-10-15', spent: 50, spend: 500, by: '2027-01-15' }
const savor = { id: 'capital-one-savor', bonus }
const citi = { id: 'citi-double-cash' }

test('a bonus below first place compares with the regular pick and keeps unrelated notes', () => {
  const rec = owned('Home Depot', [citi, savor])
  expect(rec.ranked[0]?.cardId).toBe(citi.id)
  expect(rec.decision?.cardId).toBe(savor.id)
  const extra = 'Another welcome bonus is on pace.'
  const notes = walletNotes(catalog, { ...rec, notes: [extra, ...rec.notes] })
  expect(notes.callouts).toEqual([
    'Spend $450 more by Jan 15, 2027 for the welcome bonus, worth about $200. Regular pick: Citi Double Cash at 2% vs. 1% here.',
  ])
  expect(notes.why).toEqual([
    "You're behind pace. About $102 a week will get you there.",
  ])
  expect(notes.notes).toEqual([extra])
})

test.each([
  [savor, '$0.50', true],
  [{ id: 'venmo-credit-card', bonus }, '$0.50', false],
] as const)(
  'a purchase with %o compares dollars and keeps the rate detail',
  (held, cost, known) => {
    const rec = owned('Home Depot', [citi, held], 50)
    const { callouts, why } = walletNotes(catalog, rec)
    expect(callouts[0]).toContain(
      `With Citi Double Cash you’d earn ${cost} more here.`,
    )
    expect(callouts[0]?.includes('worth about')).toBe(known)
    expect(why.join(' ')).toContain('Citi Double Cash at 2% vs. 1% here')
  },
)

test('a tie does not imply falling behind and a regular pick is not compared with itself', () => {
  const tie = owned('Chipotle', [{ id: 'chase-sapphire-preferred' }, savor])
  const tied = walletNotes(catalog, tie)
  expect(tied.callouts[0]).toContain(
    'Chase Sapphire Preferred earns the same here.',
  )
  expect(tied.why.join(' ')).not.toContain('behind pace')
  const same = walletNotes(catalog, owned('Chipotle', [citi, savor]))
  expect(same.callouts[0]).toContain('This is also the regular pick.')
  expect(same.why.join(' ')).toContain("You're behind pace.")
})

test('a credit that takes priority keeps the full credit and bonus explanation', () => {
  const rec = owned(
    'Lululemon',
    [{ id: 'amex-platinum', enrolled: ['lululemon'] }, savor],
    50,
  )
  expect(rec.notes.join(' ')).toContain('welcome bonus can catch up')
  expect(walletNotes(catalog, rec)).toEqual({
    callouts: [],
    why: [],
    notes: rec.notes,
  })
})

test('hotels keep all prepaid terms and move only the winning tie explanation under Why', () => {
  const rec = owned('hotels', [
    { id: 'chase-freedom-flex' },
    { id: 'amex-gold' },
    citi,
  ])
  expect(rec.ranked.map((row) => row.reminder)).toEqual([
    'Only for prepaid hotels booked through Amex Travel.',
    'Only for prepaid hotels booked through Chase Travel.',
    'Only for hotels booked through Citi Travel.',
  ])
  const credit = 'A credit here needs enrollment.'
  const { callouts, why, notes } = walletNotes(catalog, {
    ...rec,
    notes: [credit, ...rec.notes],
  })
  expect(callouts).toEqual([
    'Booked direct or at the hotel: Citi Double Cash, 2%.',
  ])
  expect(why).toEqual([
    'Chase Freedom Flex and Citi Double Cash also earn 5% here. Amex Gold wins the tie because its points can be worth more.',
  ])
  expect(notes).toEqual([credit])
})

test('direct hotel picks and other kinds of travel keep their original notes', () => {
  for (const rec of [
    owned('hotels', [{ id: 'wells-fargo-autograph' }]),
    owned('flights', [{ id: 'chase-freedom-flex' }, citi]),
  ]) {
    expect(walletNotes(catalog, rec)).toEqual({
      callouts: [],
      notes: rec.notes,
      why: [],
    })
  }
})
