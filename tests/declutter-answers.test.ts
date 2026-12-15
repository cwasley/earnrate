import {
  comparisonKit,
  transferReversal,
  yearTwoCost,
  verdictText,
} from '../src/engine/card-vs-card.ts'
import { sheetWording, cheatSheet } from '../src/engine/cheat-sheet.ts'
import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import { answerWording, recommend } from '../src/engine/recommend.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { compactRate } from '../src/engine/text.ts'

const catalog = await loadCatalog()
const date = '2026-12-15'
const wallet = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })
const at = (
  merchant: string,
  held = wallet('amex-blue-cash-preferred', 'amex-gold'),
  day = date,
) =>
  recommend(
    catalog,
    held,
    { merchant, date: day, channel: null, amount: null, country: 'US' },
    resolvePlace(catalog, merchant, null),
    { travelSites: true },
  )

test('the closed explanation uses the decision confidence, bank quote and switch value', () => {
  const rec = at('Whole Foods')
  expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
  expect(rec.sensitivity).toMatch(/more than 1\.5¢/)
  const { details, compact } = answerWording(catalog, rec)
  expect(details).toMatchObject({
    title: 'How this is worked out',
    open: false,
    threshold: rec.sensitivity,
    rule: rec.ranked[0]?.reasoning,
  })
  expect(details.confidence).toContain('sure answer')
  expect(details.evidence?.url).toMatch(/^https:/)
  expect(compact.join(' ')).not.toContain('a point')
  const stale = answerWording(
    catalog,
    at('Whole Foods', undefined, '2028-01-01'),
  )
  expect(stale.compact.join(' ')).toContain('last verified')
  expect(stale.details.confidence).toContain('likely')
})

test('exploration labels only the match and keeps activation, cap and expiry together', () => {
  const r = exploreCards(
    catalog,
    {
      merchant: 'restaurants',
      category: null,
      date,
      channel: null,
      amount: null,
    },
    { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
  )
  const view = answerWording(catalog, r)
  expect(view.details.confidence).toBe('Merchant match: high confidence.')
  expect(view.compact.join(' ')).toMatch(
    /Only if you activated the bonus with Chase by Dec 14, 2026.*1,500.*Dec 31/,
  )
  const first = r.ranked[0]
  if (!first) throw new Error('missing winner')
  expect(compactRate(first, view.conditions, () => false)).toBeNull()
})

test('fallback, guessed category, tax cost, prepaid route and restricted rewards survive', () => {
  const unknown = at('Zzz unknown 42')
  const show = (r: ReturnType<typeof at>) =>
    answerWording(catalog, r).compact.join(' ')
  expect(show(unknown)).toContain(unknown.warnings[0])
  const known = at('Chipotle')
  expect(
    show({
      ...known,
      merchant: { ...known.merchant, source: 'llm', confidence: 'low' },
    }),
  ).toMatch(/Guess.*restaurant/i)
  expect(show(at('taxes', wallet('capital-one-savor')))).toMatch(
    /costs about.*IRS/i,
  )
  expect(show(at('hotels', wallet('chase-sapphire-preferred')))).toMatch(
    /prepaid.*Chase Travel/i,
  )
  const brand = at('Home Depot', wallet('barclays-gap-encore-mastercard'))
  expect(show(brand)).toContain(brand.noneSpendable)
  expect(answerWording(catalog, brand).details.confidence).toBeNull()
})

test('credit and checkout balance keep their own leads', () => {
  const held = WalletSchema.parse({
    cards: [
      { id: 'amex-platinum', enrolled: ['lululemon'] },
      { id: 'citi-double-cash' },
    ],
  })
  for (const store of ['Lululemon', 'Uber']) {
    const r = at(store, held)
    expect(r.creditLead).toBeTruthy()
    expect(answerWording(catalog, r).compact).toContain(r.creditLead?.text)
    if (store === 'Uber') expect(r.balance?.name).toBe('Uber Cash')
  }
})

test('sheet wording retains the original export, travel route and row evidence', () => {
  const held = WalletSchema.parse({
    cards: [
      { id: 'chase-sapphire-preferred' },
      { id: 'citi-double-cash' },
      {
        id: 'capital-one-savor',
        bonus: {
          opened: '2026-10-15',
          spent: 50,
          spend: 500,
          by: '2027-01-15',
        },
      },
    ],
  })
  const view = sheetWording(catalog, held, date)
  expect(view.sheet).toEqual(cheatSheet(catalog, held, date))
  expect(view.subtitle).toMatch(
    /Q4 2026.*Your cards.*excludes statement credits/,
  )
  expect(view.bonus).toMatch(/welcome bonus/)
  const hotel = view.rows.find((r) => r.label === 'Hotels')
  expect(hotel?.conditions.join(' ')).toMatch(/prepaid.*Chase Travel/i)
  expect(hotel?.evidence?.quote).toBeTruthy()
  expect(hotel?.confidence).toContain('sure')
  expect(view.assumptions.join(' ')).toContain('¢')
})

test('only a reversal promotes the transfer scenario, and losses read as costs', () => {
  const gold = catalog.cards.find((c) => c.id === 'amex-gold')
  const savor = catalog.cards.find((c) => c.id === 'capital-one-savor')
  if (!gold || !savor) throw new Error('missing comparison')
  const c = comparisonKit(catalog, date)(gold, savor)
  const name = (id: string) => (id === gold.id ? 'Gold' : 'Savor')
  expect(transferReversal(c, name)).toBe('Transfers can put Gold ahead.')
  expect(transferReversal({ ...c, transfer: null }, name)).toBeNull()
  const year = {
    ...c.year,
    a: { ...c.year.a, net: -10 },
    b: { ...c.year.b, net: -20 },
  }
  expect(transferReversal({ ...c, year }, name)).toBeNull()
  expect(verdictText({ ...c, year }, name, false)).toContain(
    'costs about $10 less',
  )
  expect(yearTwoCost(-10, 'Gold')).toBe('Gold costs $10 more in year two.')
  expect(yearTwoCost(-0.2, 'Gold')).toBeNull()
})

test('compact answers keep the scope, refusal and booking terms or omit the rate', () => {
  const cards = wallet('amex-gold', 'chase-sapphire-preferred')
  const costco = answerWording(catalog, at('Costco', cards))
  expect(costco.compact.join(' ')).toMatch(/Visa|American Express/)
  const flights = answerWording(catalog, at('flights', wallet('amex-gold')))
  expect(flights.compact.join(' ')).toMatch(/direct/i)
  const tax = answerWording(catalog, at('taxes', cards))
  expect(tax.figure).toMatch(/IRS/)
  expect(tax.scope).toBe('Your cards')
})

test('welcome bonus comparisons show the value at the brand', () => {
  const held = WalletSchema.parse({
    cards: [
      { id: 'citi-double-cash' },
      {
        id: 'barclays-gap-encore-mastercard',
        bonus: {
          opened: '2026-10-15',
          spent: 50,
          spend: 500,
          by: '2027-01-15',
        },
      },
    ],
  })
  const view = answerWording(catalog, at('Home Depot', held))
  expect(view.compact.join(' ')).toContain('2% vs. 1% · Gap only')
  expect(view.details.bonus).toContain('2% vs. 1% · Gap only')
})

const explore = (merchant: string, filters = ALL_PERSONAL_CARDS) =>
  exploreCards(
    catalog,
    { merchant, category: null, date, channel: null, amount: null },
    { filters, memberships: [], valuations: {} },
  )

test('only unrestricted rankings say every card', () => {
  expect(answerWording(catalog, explore('restaurants')).scope).toBe(
    'Every card',
  )
  for (const filter of [
    { business: true },
    { noAnnualFee: true },
    { issuer: 'Chase' },
  ]) {
    const result = explore('restaurants', { ...ALL_PERSONAL_CARDS, ...filter })
    expect(answerWording(catalog, result).scope).toBe('Filtered cards')
  }
})

test('compact Costco warnings count excluded cards or group wallet names', () => {
  const result = explore('Costco')
  const view = answerWording(catalog, result)
  expect(view.compact.filter((line) => line.includes('Visa'))).toEqual([
    expect.stringContaining(
      `${String(result.excluded.length)} cards left out.`,
    ),
  ])
  const held = wallet('amex-gold', 'amex-platinum', 'chase-sapphire-preferred')
  const { compact } = answerWording(catalog, at('Costco', held))
  expect(compact.join(' ')).toMatch(/Can't use: .*Gold and .*Platinum/)
})

test('compact tax rankings show the net once and keep the processor fee', () => {
  const result = explore('taxes')
  const { compact } = answerWording(catalog, result)
  expect(compact).toContain(result.taxNet?.headline)
  expect(compact).toContain(result.taxNet?.note)
  expect(compact).not.toContain(result.categoryNote)
})
