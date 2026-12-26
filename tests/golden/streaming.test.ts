import { expect, test } from 'vitest'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { billsAudit } from '../../src/engine/bills.ts'
import {
  cardWorthBasis,
  cardWorthView,
  worthOffers,
} from '../../src/engine/offer-worth.ts'
import { compareOffers } from '../../src/engine/offers.ts'
import { recommend } from '../../src/engine/recommend.ts'
import {
  resolveSpendLines,
  simulateWallet,
  spendLineFor,
} from '../../src/engine/simulate.ts'
import { resolveLine } from '../../src/import/analyze.ts'
import {
  categoryResolution,
  resolvePlace,
  withCallerCategory,
} from '../../src/merchants/resolve.ts'
import { spendingAmounts } from '../../src/engine/spending-range.ts'
import { reportNotes, reportStart } from '../../src/engine/wallet-report.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import { loadCatalog } from '../../src/data/load.ts'
import { decodeReport, encodeReport } from '../../site/rate/link.ts'

const catalog = await loadCatalog()
const DATE = '2026-12-26'
const LIKE = 'Assumes a service like Netflix. Banks differ on which ones count.'
const BCP = 'amex-blue-cash-preferred'
const SAVOR = 'capital-one-savor'

const wallet = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })
const purchase = (merchant: string, country = 'US') => ({
  merchant,
  amount: null,
  channel: null,
  date: DATE,
  country,
})
const answer = (merchant: string, ids: string[], country = 'US') =>
  recommend(
    catalog,
    wallet(...ids),
    purchase(merchant, country),
    resolvePlace(catalog, merchant, null),
    { today: DATE },
  )
const everyCard = (merchant: string) =>
  exploreCards(
    catalog,
    { ...purchase(merchant), category: null },
    { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
  )

const goldenTest = test

goldenTest.each(['streaming', 'Streaming services', 'my subscriptions'])(
  '#70a "%s" is answered as at Netflix: Blue Cash Preferred over Savor, and not as a sure answer',
  (typed) => {
    const r = answer(typed, [BCP, SAVOR])
    expect(r.decision).toMatchObject({
      cardId: BCP,
      effectiveReturnPct: 6,
      confidence: 'medium',
    })
    expect(r.merchant).toMatchObject({
      merchantId: null,
      resolvedName: 'Streaming services',
      source: 'category',
    })
    expect(r.assumptions).toContain(LIKE)
    const said = formatRecommendation(r, purchase(typed), catalog)
    expect(said).toContain('This is a likely answer, not a sure one.')
    expect(said).not.toContain('sure answer')
  },
)

goldenTest(
  '#70b every card earns on streaming what it earns at Netflix',
  () => {
    const rates = (merchant: string) =>
      everyCard(merchant).ranked.map((e) => [e.cardId, e.effectiveReturnPct])
    expect(rates('streaming')).toEqual(rates('Netflix'))
    expect(rates('streaming')[0]).toEqual([BCP, 6])
    expect(everyCard('streaming').assumptions).toContain(LIKE)
  },
)

goldenTest.each([
  ['Netflix', 6],
  ['Hulu', 6],
  ['Spotify', 6],
  ['Apple Music', 6],
  ['YouTube TV', 6],
  ['Amazon Music', 6],
  ['Crunchyroll', 1],
])('#70c %s is answered by its own name', (typed, pct) => {
  const r = answer(typed, [BCP])
  expect(r.merchant.like).toBeUndefined()
  expect(r.ranked[0]?.effectiveReturnPct).toBe(pct)
  expect(r.assumptions).not.toContain(LIKE)
})

goldenTest(
  '#70d a service earnrate doesn’t know is never taken for Netflix, from a statement or a chat',
  () => {
    const statement = resolveLine(catalog, {
      description: 'VIDFLIX.COM',
      category: 'streaming',
      issuerCategory: 'Entertainment',
      amount: 12,
      date: DATE,
    }).merchant
    const chat = withCallerCategory(
      resolvePlace(catalog, 'Vidflix', null),
      'streaming',
      catalog,
    )
    for (const merchant of [statement, chat]) {
      const r = recommend(
        catalog,
        wallet(BCP),
        purchase(merchant.input),
        merchant,
      )
      expect(merchant).toMatchObject({ category: 'streaming' })
      expect(r.decision?.effectiveReturnPct).toBe(1)
      expect(r.assumptions).not.toContain(LIKE)
    }
  },
)

goldenTest(
  '#70e a gift card, or another kind of purchase, isn’t either',
  () => {
    const gift = resolvePlace(catalog, 'streaming gift card', null)
    expect(gift.like).toBeUndefined()
    const streaming = resolvePlace(catalog, 'streaming', null)
    for (const data of [catalog, undefined])
      expect(withCallerCategory(streaming, 'dining', data).like).toBeUndefined()
    for (const c of catalog.categories)
      expect([
        c.id,
        categoryResolution(catalog, c.id, null).like?.name,
      ]).toEqual([c.id, c.id === 'streaming' ? 'Netflix' : undefined])
  },
)

goldenTest('#70f abroad, a rate for U.S. subscriptions doesn’t count', () => {
  expect(answer('streaming', [BCP], 'FR').ranked[0]?.matchedRule).toBeNull()
})

goldenTest(
  '#70g a year of streaming spending earns the same, and says so',
  () => {
    const year = (merchant: string | null) =>
      simulateWallet(
        catalog,
        wallet(BCP),
        resolveSpendLines(catalog, [
          { merchant, category: 'streaming', monthly: 40 },
        ]),
        DATE,
      )
    expect(year(null).rewards).toBe(28.8)
    expect(year(null).rewards).toBe(year('Netflix').rewards)
    expect(year(null).notes).toContain(LIKE)
    expect(year('Netflix').notes).not.toContain(LIKE)
  },
)

goldenTest(
  '#70h "Something else" under Streaming on a bill is a service earnrate doesn’t know',
  () => {
    const [bill] = billsAudit(
      catalog,
      wallet(BCP, SAVOR, 'chase-sapphire-preferred'),
      [{ merchant: null, category: 'streaming', monthly: 20 }],
      { date: DATE },
    ).bills
    expect(bill).toMatchObject({ cardId: SAVOR, yearly: 7.2 })
    expect(bill?.returnPct).toBeCloseTo(3)
    expect(bill?.merchant).toMatchObject({
      category: 'streaming',
      confidence: 'high',
    })
    expect(bill?.assumptions).not.toContain(LIKE)
  },
)

goldenTest(
  '#70i "Other streaming" in a month of spending isn’t either, before or after a link',
  () => {
    const lines = (what: string) =>
      resolveSpendLines(catalog, [spendLineFor(catalog, what, 40)])
    const shared = (what: string) => {
      const input = {
        cards: [{ id: BCP, picks: {} }],
        memberships: [],
        valuations: {},
      }
      const back = decodeReport(
        catalog,
        encodeReport(catalog, { input, lines: lines(what) }),
      )
      return back.ok ? (back.link.lines ?? []) : []
    }
    for (const read of [lines, shared]) {
      const year = (what: string) =>
        simulateWallet(catalog, wallet(BCP), read(what), DATE)
      expect(year('Other streaming').rewards).toBe(4.8)
      expect(year('Other streaming').notes).not.toContain(LIKE)
      expect(year('Streaming').rewards).toBe(28.8)
      expect(year('Streaming').notes).toContain(LIKE)
    }
  },
)

const month = (...rows: string[]) =>
  spendingAmounts(catalog, {
    lines: resolveSpendLines(
      catalog,
      rows.map((what) => spendLineFor(catalog, what, 100)),
    ),
  })
const FILTERS = {
  kind: 'any',
  business: false,
  noAnnualFee: false,
  includeHeld: false,
} as const

goldenTest.each([
  ['a plain streaming amount', month('Dining', 'Streaming'), 1],
  ['a named service', month('Dining', 'Streaming (Netflix)'), 0],
  ['"Other streaming"', month('Dining', 'Other streaming'), 0],
  ['other spending', month('Dining'), 0],
  ['the typical month', spendingAmounts(catalog), 0],
  ['a range', spendingAmounts(catalog, { range: '1000-to-2000' }), 0],
])(
  '#70j with %s, card worth, Next card and the rate page say so only for plain streaming',
  (_, spending, times) => {
    const held = wallet(SAVOR)
    const { lines } = spending.middle
    const typical = spending.kind !== 'yours'
    const said = (notes: string[]) => notes.filter((n) => n === LIKE).length
    for (const w of [held, wallet()]) {
      const basis = cardWorthBasis(catalog, w, BCP, DATE, spending)
      if (basis === null) throw new Error('no answer')
      expect(said(cardWorthView(basis).notes)).toBe(times)
      expect(said(worthOffers(catalog, w, FILTERS, DATE, spending).notes)).toBe(
        times,
      )
    }
    expect(
      said(
        compareOffers(catalog, held, FILTERS, DATE, { lines, typical }).notes,
      ),
    ).toBe(times)
    const input = {
      cards: [{ id: BCP, picks: {} }],
      memberships: [],
      valuations: {},
    }
    const back = decodeReport(catalog, encodeReport(catalog, { input, lines }))
    if (!back.ok) throw new Error(back.message)
    for (const read of [lines, back.link.lines ?? []]) {
      const start = reportStart(catalog, input, DATE, { lines: read, typical })
      expect(said(reportNotes(catalog, start, DATE))).toBe(times)
    }
  },
)
