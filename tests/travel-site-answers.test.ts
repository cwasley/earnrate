import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { recommend } from '../src/engine/recommend.ts'
import { verdictDetail } from '../src/engine/text.ts'
import { formatRecommendation } from '../src/format/recommendation.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import type { Wallet, WalletCard } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
const date = '2026-12-11'

const wallet = (cards: (string | Partial<WalletCard>)[]): Wallet => ({
  cards: cards.map((c) =>
    typeof c === 'string'
      ? { id: c, cap_usage: {}, activated: [] }
      : { id: '', cap_usage: {}, activated: [], ...c },
  ),
  memberships: [],
  valuations: {},
})

const answer = (
  cards: (string | Partial<WalletCard>)[],
  merchant: string,
  amount: number | null = 100,
) => {
  const purchase = { merchant, amount, channel: null, date, country: 'US' }
  const rec = recommend(
    catalog,
    wallet(cards),
    purchase,
    resolvePlace(catalog, merchant, null),
    { today: date },
  )
  return { rec, text: formatRecommendation(rec, purchase, catalog) }
}

describe("a travel site's own credit in an answer about a booking there", () => {
  test('the headline assumes an untracked Chase Travel hotel credit is already used', () => {
    const { rec, text } = answer(
      ['chase-sapphire-preferred'],
      'hotels booked through Chase Travel',
    )
    expect(text).toContain(
      'Use Chase Sapphire Preferred Card: 5% back, about $5.00, assuming its Chase Travel hotel credit is already used this cardmember year.',
    )
    expect(text).toContain(
      "Has a Chase Travel hotel credit ($100 back each cardmember year) here; give the card's anniversary to track it.",
    )
    expect(text).not.toMatch(/hotels through Chase Travel credit/)
    const top = rec.ranked[0]
    expect(top?.credit?.assumedUsed).toBe(true)
    expect(
      verdictDetail(
        top?.effectiveReturnPct ?? 0,
        top?.earned ?? null,
        top?.credit ?? null,
      ),
    ).toBe(
      '5% back, about $5.00, assuming its Chase Travel hotel credit is already used this cardmember year',
    )
  })

  test('a tracked credit is counted as before, with no assumption', () => {
    const { rec, text } = answer(
      [{ id: 'chase-sapphire-preferred', anniversary: '03-15' }],
      'hotels booked through Chase Travel',
    )
    expect(rec.ranked[0]?.credit?.assumedUsed).toBeUndefined()
    expect(text).toContain(
      'Use Chase Sapphire Preferred Card: 5% back, about $5.00, plus $100 back from its Chase Travel hotel credit.',
    )
  })

  test('a credit that pays at a store, not a travel site, adds no assumption', () => {
    const { rec } = answer(['amex-platinum'], 'lululemon')
    expect(rec.ranked[0]?.credit?.assumedUsed).toBeUndefined()
  })
})
