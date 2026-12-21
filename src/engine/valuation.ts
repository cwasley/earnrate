import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { pooledText, shortCardName, unpooledText } from './text.ts'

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

// `alsoHeld`: cards the person holds outside `wallet`, which a card ranked
// on its own combines its points through all the same.
export function cardValuation(
  catalog: Catalog,
  wallet: Wallet,
  card: Card,
  alsoHeld: readonly { id: string }[] = [],
): Valuation {
  const held = new Set([...wallet.cards, ...alsoHeld].map((c) => c.id))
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

// Rewards in `currency` that can be spent only at one brand's stores
// (data/perks.yaml `brand_only`): that brand's merchant ids, else null.
export const brandOnlyAt = (
  catalog: Pick<Catalog, 'perks'>,
  currency: string,
): string[] | null =>
  catalog.perks?.brand_only?.find((b) => b.currency === currency)?.at ?? null

// Whether rewards in `currency` count on a purchase at `merchantIds` (the
// merchant and its parent, `PurchaseContext.merchantIds`): brand-only
// rewards count only at their brand, which keeps them out of the ranking
// everywhere else.
export function countsAt(
  catalog: Pick<Catalog, 'perks'>,
  currency: string,
  merchantIds: readonly string[],
): boolean {
  const at = brandOnlyAt(catalog, currency)
  return at === null || merchantIds.some((m) => at.includes(m))
}

// A card's valuation for one purchase, at `merchantIds`: brand-only rewards
// away from their brand are worth nothing here, `onlyAt` names where they
// can be spent and `brandCents` what each is worth there.
export type PurchaseValuation = Valuation & {
  onlyAt: string[] | null
  brandCents: number | null
}
export function purchaseValuation(
  catalog: Catalog,
  wallet: Wallet,
  card: Card,
  merchantIds: readonly string[],
  alsoHeld: readonly { id: string }[] = [],
): PurchaseValuation {
  const valuation = cardValuation(catalog, wallet, card, alsoHeld)
  // At its own stores the rewards count at face value, so the row can show
  // the rate and earned amount. The comparison names the restricted currency.
  return countsAt(catalog, valuation.currency, merchantIds)
    ? { ...valuation, onlyAt: null, brandCents: null }
    : {
        ...valuation,
        centsPerUnit: 0,
        range: null,
        onlyAt: brandOnlyAt(catalog, valuation.currency),
        brandCents: valuation.centsPerUnit,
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

// Shown cards ranked from every card that combine their points through a
// card the person holds, as they would in their wallet: one sentence per
// currency and the held cards it goes through.
export function pooledNotes(
  catalog: Catalog,
  valuations: Wallet['valuations'],
  held: readonly WalletCard[],
  shown: readonly { cardId: string; currency: string }[],
): string[] {
  const cents = (id: string) =>
    currencyValuation(catalog, { valuations }, id).centsPerUnit
  const groups = new Map<
    string,
    { pool: string; cards: string[]; with: string[] }
  >()
  for (const s of shown) {
    const card = catalog.cards.find((c) => c.id === s.cardId)
    const pool = card?.pools_into
    if (!card || !pool || s.currency !== pool.currency) continue
    if (card.currency === pool.currency) continue
    if (cents(pool.currency) <= cents(card.currency)) continue
    const through = held
      .filter((h) => pool.when_wallet_has.includes(h.id))
      .map(
        (h) =>
          h.checkout_label ??
          shortCardName(catalog.cards.find((c) => c.id === h.id)?.name ?? h.id),
      )
    if (through.length === 0) continue
    const key = `${pool.currency} ${through.join(',')}`
    const group = groups.get(key) ?? {
      pool: pool.currency,
      cards: [],
      with: through,
    }
    if (!group.cards.includes(card.name)) group.cards.push(card.name)
    groups.set(key, group)
  }
  return [...groups.values()].map((g) =>
    pooledText(catalog, {
      cards: g.cards,
      pool: g.pool,
      cents: cents(g.pool),
      with: g.with,
    }),
  )
}
