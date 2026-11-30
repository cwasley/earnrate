import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { unpooledText } from './text.ts'

export type Valuation = {
  currency: string
  centsPerUnit: number
  range: [number, number] | null
  pooledFrom: string | null // the card's own currency, when it pooled into another
}

export function currencyValuation(
  catalog: Catalog,
  wallet: Pick<Wallet, 'valuations'>,
  currencyId: string,
): Omit<Valuation, 'pooledFrom'> {
  const currency = catalog.currencies.find((c) => c.id === currencyId)
  if (!currency) throw new Error(`unknown currency '${currencyId}'`)

  let cents = currency.value_cents
  let range = currency.range ?? null
  const override = wallet.valuations[currencyId]
  if (typeof override === 'number') {
    cents = override
  } else if (override) {
    if (override.redemption !== undefined) {
      cents = currency.redemptions?.[override.redemption] ?? cents
    }
    if (override.value !== undefined) cents = override.value
    if (override.range) range = override.range
  }
  return { currency: currencyId, centsPerUnit: cents, range }
}

export function cardValuation(
  catalog: Catalog,
  wallet: Wallet,
  card: Card,
): Valuation {
  const held = new Set(wallet.cards.map((c) => c.id))
  const pool = card.pools_into
  if (pool && pool.when_wallet_has.some((id) => held.has(id))) {
    return {
      ...currencyValuation(catalog, wallet, pool.currency),
      pooledFrom: card.currency,
    }
  }
  return {
    ...currencyValuation(catalog, wallet, card.currency),
    pooledFrom: null,
  }
}

// Shown cards that earn their own currency here though they combine into one
// the person saved a higher value for, since no card they'd combine through
// is in the wallet: one sentence per currency they'd combine into.
export function unpooledNotes(
  catalog: Catalog,
  valuations: Wallet['valuations'],
  shown: readonly { cardId: string; currency: string }[],
): string[] {
  const cents = (id: string) =>
    currencyValuation(catalog, { valuations }, id).centsPerUnit
  const byPool = new Map<string, Card[]>()
  for (const s of shown) {
    const card = catalog.cards.find((c) => c.id === s.cardId)
    const pool = card?.pools_into
    if (!card || !pool || s.currency !== card.currency) continue
    if (valuations[pool.currency] === undefined) continue
    if (cents(pool.currency) <= cents(card.currency)) continue
    const cards = byPool.get(pool.currency) ?? []
    if (!cards.includes(card)) byPool.set(pool.currency, [...cards, card])
  }
  return [...byPool].map(([pool, cards]) => {
    const own = cards[0]?.currency ?? ''
    const through = [
      ...new Set(cards.flatMap((c) => c.pools_into?.when_wallet_has ?? [])),
    ]
    return unpooledText(catalog, {
      cards: cards.map((c) => c.name),
      own,
      ownCents: cents(own),
      pool,
      savedCents: cents(pool),
      with: through.map(
        (id) => catalog.cards.find((c) => c.id === id)?.name ?? id,
      ),
    })
  })
}
