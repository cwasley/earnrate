import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { recommend } from '../src/engine/recommend.ts'
import { shortReason } from '../src/engine/short-reason.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { answerReason } from '../site/app/answer-page.ts'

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
