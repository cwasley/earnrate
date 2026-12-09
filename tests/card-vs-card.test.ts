import { beforeAll, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  additionTo,
  additionText,
  closestSibling,
  comparePartners,
  comparisonKit,
  transferText,
  typicalInput,
  verdictText,
  walletInput,
  type CardComparison,
} from '../src/engine/card-vs-card.ts'
import { compareOffers } from '../src/engine/offers.ts'
import type { Card } from '../src/schema/card.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'

const TODAY = '2026-12-01'
let catalog: Catalog
const card = (id: string): Card => {
  const found = catalog.cards.find((c) => c.id === id)
  if (!found) throw new Error(`no card ${id}`)
  return found
}
const wallet = (raw: unknown): Wallet => WalletSchema.parse(raw)

beforeAll(async () => {
  catalog = await loadCatalog()
})

test("a card's partners are its closest sibling, then its matchups", () => {
  const gold = card('amex-gold')
  const partners = comparePartners(catalog, gold).map((c) => c.id)
  expect(partners[0]).toBe(closestSibling(catalog, gold)?.id)
  expect(partners).toContain('chase-sapphire-preferred')
  expect(partners).toContain('capital-one-savor')
  expect(new Set(partners).size).toBe(partners.length)
  for (const id of partners) expect(card(id).business).toBe(false)
})

test('a card Costco refuses says why in its row', () => {
  const c = comparisonKit(catalog, TODAY)(
    card('amex-gold'),
    card('chase-sapphire-preferred'),
  )
  const costco = c.rows.find((r) => r.label === 'Costco')
  expect(costco?.a.entry).toBeNull()
  expect(costco?.a.excluded).toBe('Costco takes only Visa in-store.')
  expect(costco?.winner).toBe('b')
})

test('a rule on a broader category than a fixed row adds no row', () => {
  const c = comparisonKit(catalog, TODAY)(
    card('chase-freedom-flex'),
    card('chase-freedom-unlimited'),
  )
  const labels = c.rows.map((r) => r.label)
  expect(labels).toContain('Groceries')
  expect(labels).not.toContain('Grocery stores')
})

test("the wallet's point values and marked credits change the year", () => {
  const plain = comparisonKit(catalog, TODAY)(
    card('amex-gold'),
    card('chase-sapphire-preferred'),
  )
  const mine = wallet({
    version: 1,
    valuations: { MR: 2 },
    memberships: [],
    cards: [{ id: 'amex-gold', enrolled: ['dining', 'dunkin'] }],
  })
  const c = comparisonKit(
    catalog,
    TODAY,
    walletInput(catalog, mine),
  )(card('amex-gold'), card('chase-sapphire-preferred'))
  expect(c.value.a.centsPerUnit).toBe(2)
  expect(c.year.a.rewards).toBeCloseTo(plain.year.a.rewards * 2, 0)
  expect(c.year.a.heldCredits).toBe(204)
  expect(c.year.a.net).toBeCloseTo(
    c.year.a.rewards + 204 - (card('amex-gold').annual_fee ?? 0),
    2,
  )
  expect(c.year.b.heldCredits).toBe(0)
  expect(c.year.b.net).toBe(plain.year.b.net)
  expect(c.transfer?.cents).toBe(plain.transfer?.cents)
})

test('the verdict names the card that nets more, for you or at typical spending', () => {
  const c = comparisonKit(catalog, TODAY)(
    card('amex-gold'),
    card('chase-sapphire-preferred'),
  )
  const name = (id: string) => card(id).name
  const gap = Math.abs(Math.round(c.year.a.net) - Math.round(c.year.b.net))
  const text = verdictText(c, name, false)
  expect(text).toMatch(/^At typical U\.S\. spending, /)
  expect(text).toContain(`about $${String(gap)} more a year`)
  expect(verdictText(c, name, true)).toMatch(/^For you, /)

  const year = (net: number) => ({ ...c.year.a, net })
  const even: CardComparison = {
    ...c,
    year: { a: year(300.2), b: year(299.8), spend: 24_000 },
  }
  expect(verdictText(even, name, true)).toBe(
    `For you, the ${name('amex-gold')} and the ${name('chase-sapphire-preferred')} come out even: about $300 a year each after fees.`,
  )
  const close: CardComparison = {
    ...c,
    year: { a: year(400), b: year(480), spend: 24_000 },
  }
  expect(verdictText(close, name, true)).toBe(
    `For you, it's close: the ${name('chase-sapphire-preferred')} nets about $80 more a year than the ${name('amex-gold')}.`,
  )
  const far: CardComparison = {
    ...c,
    year: { a: year(100), b: year(480), spend: 24_000 },
  }
  expect(verdictText(far, name, true)).not.toContain('close')
})

test('when both cards cost more than they earn, it says which costs less, with no minus sign', () => {
  const c = comparisonKit(catalog, TODAY)(
    card('chase-sapphire-reserve'),
    card('amex-platinum'),
  )
  const name = (id: string) => card(id).name
  const year = (net: number) => ({ ...c.year.a, net })
  const at = (
    a: number,
    b: number,
    ta: number,
    tb: number,
  ): CardComparison => ({
    ...c,
    year: { a: year(a), b: year(b), spend: 24_000 },
    transfer: c.transfer && {
      ...c.transfer,
      a: { ...c.transfer.a, net: ta },
      b: { ...c.transfer.b, net: tb },
    },
  })
  const costs = at(-453, -627, -214, -440)
  expect(verdictText(costs, name, false)).toBe(
    `At typical U.S. spending, the ${name('chase-sapphire-reserve')} costs about $174 less a year than the ${name('amex-platinum')} after fees.`,
  )
  expect(transferText(catalog, costs)).toMatch(
    /, the chase-sapphire-reserve still costs less: about \$214 a year against \$440 for the amex-platinum\.$/,
  )
  expect(transferText(catalog, at(-627, -453, -214, -440))).toMatch(
    /, the chase-sapphire-reserve costs less instead: about \$214 a year against \$440 for the amex-platinum\.$/,
  )
  expect(transferText(catalog, at(-453, -627, 120, -60))).toMatch(
    /, the chase-sapphire-reserve still earns more: about \$120 a year, while the amex-platinum costs about \$60 a year\.$/,
  )
  expect(verdictText(at(-300.2, -299.8, 0, 0), name, true)).toBe(
    `For you, the ${name('chase-sapphire-reserve')} and the ${name('amex-platinum')} cost the same: about $300 a year each after fees.`,
  )
  expect(transferText(catalog, at(0, 0, -80, -80))).toMatch(
    /, they cost the same: about \$80 a year each\.$/,
  )
  for (const text of [
    verdictText(costs, name, false),
    transferText(catalog, costs),
    transferText(catalog, at(-453, -627, 120, -60)),
  ])
    expect(text).not.toMatch(/[-–−]\$/)
})

test("what a card adds beside the wallet is Next card's math", () => {
  const mine = wallet({
    version: 1,
    valuations: {},
    memberships: [],
    cards: [{ id: 'amex-gold' }],
  })
  const sapphire = card('chase-sapphire-preferred')
  const { lines } = typicalInput(catalog)
  const add = additionTo(catalog, mine, sapphire, lines, TODAY)
  const offers = compareOffers(
    catalog,
    mine,
    {
      kind: 'any',
      business: false,
      noAnnualFee: false,
      includeHeld: false,
    },
    TODAY,
  )
  const ranked = offers.offers.find((o) => o.cardId === sapphire.id)
  expect(add?.plan).toEqual(ranked?.plan)
  expect(add?.gain).toBe(ranked?.plan?.yearTwo)
  const [lead, bonus] = additionText(
    add ?? ({} as never),
    'your Amex Gold',
    'Sapphire Preferred',
  )
  expect(lead).toMatch(/^Beside your Amex Gold, the Sapphire Preferred would /)
  expect(bonus).toMatch(/^With its welcome bonus, about \$[\d,]+ ahead over/)

  const costco = additionTo(
    catalog,
    mine,
    card('citi-costco-anywhere-visa'),
    lines,
    TODAY,
  )
  expect(costco?.plan).toBeNull()
  expect(costco?.membership).toBe('costco')
})

test('the same pair comes out the same every time', () => {
  const make = () =>
    JSON.stringify(
      comparisonKit(catalog, TODAY)(
        card('citi-custom-cash'),
        card('bank-of-america-customized-cash-rewards'),
      ),
    )
  expect(make()).toBe(make())
})
