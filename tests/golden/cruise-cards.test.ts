import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { compareOffers } from '../../src/engine/offers.ts'
import { withValuationProfile } from '../../src/engine/profiles.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { currencyName } from '../../src/engine/text.ts'
import { formatOffers } from '../../src/format/offers.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'

const goldenTest = test
const DATE = '2026-12-18'
const ROYAL_ONE = 'bank-of-america-royal-one'
const ROYAL_ONE_PLUS = 'bank-of-america-royal-one-plus'
const CARNIVAL = 'barclays-carnival-rewards-mastercard'
const NORWEGIAN = 'bank-of-america-norwegian-cruise-line'
const PRINCESS = 'barclays-princess-rewards-visa'
const SAPPHIRE = 'chase-sapphire-preferred'
// 1% cash back on everything outside its bonus categories.
const ONE_PERCENT = 'amex-blue-cash-everyday'

let catalog: Catalog
beforeAll(async () => {
  catalog = await loadCatalog()
})

const pick = (card: string, merchant: string) => {
  const purchase = {
    merchant,
    amount: 500,
    channel: null,
    date: DATE,
    country: 'US',
  }
  const wallet = WalletSchema.parse({
    cards: [{ id: card }, { id: ONE_PERCENT }],
  })
  return recommend(
    catalog,
    wallet,
    purchase,
    resolvePlace(catalog, merchant, null),
    { today: DATE },
  )
}

const everyCard = (merchant: string) =>
  exploreCards(
    catalog,
    { merchant, category: null, amount: null, channel: null, date: DATE },
    { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
  )

describe("each cruise line's card earns its bonus on that line's fares and onboard charges", () => {
  goldenTest.each([
    [ROYAL_ONE, 'Royal Caribbean', 3],
    [ROYAL_ONE, 'Royal Caribbean onboard', 3],
    [ROYAL_ONE, 'Celebrity Cruises', 3],
    [ROYAL_ONE, 'Silversea', 3],
    [ROYAL_ONE_PLUS, 'Royal Caribbean', 4],
    [ROYAL_ONE_PLUS, 'Royal Caribbean onboard', 4],
    [ROYAL_ONE_PLUS, 'Celebrity Cruises', 4],
    [ROYAL_ONE_PLUS, 'Silversea', 4],
    [ROYAL_ONE_PLUS, 'Icon of the Seas', 4],
    [ROYAL_ONE_PLUS, 'Celebrity Beyond onboard spa', 4],
    [ROYAL_ONE_PLUS, 'Silver Nova onboard', 4],
    [CARNIVAL, 'Carnival', 3],
    [CARNIVAL, 'Carnival onboard', 3],
    [NORWEGIAN, 'Norwegian Cruise Line', 3],
    [NORWEGIAN, 'NCL onboard', 3],
    [PRINCESS, 'Princess Cruises', 2],
    [PRINCESS, 'Princess Cruises onboard', 2],
  ])('%s at %s: %d%%', (card, merchant, pct) => {
    const rec = pick(card, merchant)
    expect(rec.decision?.cardId).toBe(card)
    expect(rec.ranked[0]?.effectiveReturnPct).toBeCloseTo(pct)
    expect(rec.ranked[0]?.brandOnly).toBeUndefined()
    const row = everyCard(merchant).ranked.find((r) => r.cardId === card)
    expect(row?.effectiveReturnPct).toBeCloseTo(pct)
  })

  goldenTest(
    'Royal ONE and Carnival points are spendable only with their own cruise lines, so neither card leads elsewhere',
    () => {
      expect(pick(ROYAL_ONE, 'Carnival').decision?.cardId).toBe(ONE_PERCENT)
      expect(pick(CARNIVAL, 'Royal Caribbean').decision?.cardId).toBe(
        ONE_PERCENT,
      )
      for (const place of ['Groceries', 'Shell', 'Norwegian Cruise Line']) {
        const ids = everyCard(place).ranked.map((r) => r.cardId)
        expect(ids).not.toContain(ROYAL_ONE)
        expect(ids).not.toContain(ROYAL_ONE_PLUS)
        expect(ids).not.toContain(CARNIVAL)
      }
    },
  )

  goldenTest(
    "the Norwegian and Princess cards' points redeem beyond the line, so they earn their everyday rate at another line",
    () => {
      const carnival = everyCard('Carnival').ranked
      expect(
        carnival.find((r) => r.cardId === NORWEGIAN)?.effectiveReturnPct,
      ).toBeCloseTo(1)
      expect(
        carnival.find((r) => r.cardId === PRINCESS)?.effectiveReturnPct,
      ).toBeCloseTo(1)
    },
  )
})

goldenTest(
  'the Carnival fare comparison names the value of both currencies',
  () => {
    const wallet = withValuationProfile(
      WalletSchema.parse({
        cards: [{ id: CARNIVAL }, { id: SAPPHIRE }, { id: 'citi-double-cash' }],
      }),
      'flat',
    )
    const rec = recommend(catalog, wallet, {
      merchant: 'Carnival Cruise',
      amount: 100,
      date: DATE,
      channel: null,
      country: 'US',
    })
    expect(rec.decision?.cardId).toBe(CARNIVAL)
    expect(rec.sensitivity).toBe(
      'At 1¢ per Carnival Rewards point, Chase Sapphire Preferred wins if Chase Ultimate Rewards points are worth more than 1.5¢.',
    )
  },
)

goldenTest('welcome offer values name where cruise points can be spent', () => {
  const offers = compareOffers(
    catalog,
    withValuationProfile(
      WalletSchema.parse({ cards: [{ id: 'citi-double-cash' }] }),
      'flat',
    ),
    {
      kind: 'any',
      business: false,
      noAnnualFee: false,
      includeHeld: false,
      only: [ROYAL_ONE, CARNIVAL, SAPPHIRE],
    },
    DATE,
  )
  const text = formatOffers(
    offers,
    (id) => currencyName(catalog, id),
    true,
    catalog,
  )
  expect(text).toContain('Bonus worth about $500 · Carnival Cruise Line only.')
  expect(text).toContain('Bonus worth about $300 · Royal Caribbean Group only.')
  expect(text).toContain(
    "The bonus alone is worth about $655 after the first year's fee.",
  )
})

describe('onboard charges earn as onboard, not as a cruise fare', () => {
  goldenTest.each([
    'PRINCESS CRUISES-ONBOARD',
    'DISNEY CRUISE LINE-ONBOARD',
    'ROYAL CARIBBEAN SEAPASS',
    'RCCL*SEAPASS',
  ])('Chase Sapphire Preferred at %s: 1x', (merchant) => {
    const row = pick('chase-sapphire-preferred', merchant).ranked.find(
      (r) => r.cardId === 'chase-sapphire-preferred',
    )
    expect(row?.effectiveReturnPct).toBeCloseTo(
      pick('chase-sapphire-preferred', 'Hardware store').ranked.find(
        (r) => r.cardId === 'chase-sapphire-preferred',
      )?.effectiveReturnPct ?? 0,
    )
  })
})
