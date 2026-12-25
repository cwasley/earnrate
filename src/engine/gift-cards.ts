import type { Catalog } from '../schema/catalog.ts'
import type { GiftCardTerm } from '../schema/perks.ts'
import { normalizeMerchantName } from '../merchants/resolve.ts'
import type { MerchantResolution } from './types.ts'

type Terms = Pick<Catalog, 'perks' | 'purchaseTerms'>

export type Sold = Pick<
  MerchantResolution,
  'merchantId' | 'giftCard' | 'cashLike'
> &
  Partial<Pick<MerchantResolution, 'channel' | 'input'>>

// What cards' own terms say of a gift card, or of a payment many banks don't
// count as a purchase (`cashLike`), which only leaves cards out whole.
export type SaidTerms = {
  nothing: Set<string> // cards that earn nothing on it
  sent: boolean // sending money, with no service named
  unpaid: Set<string> // `termKey`s of the rates not paid on it
  // `termKey`s of the rates the words typed leave open, to what to know.
  open: Map<string, string>
  credits: Set<string> // `termKey`s of the credits not paid on it
}

export const termKey = (cardId: string, ruleId: string | null) =>
  `${cardId}/${ruleId ?? ''}`

const SENDING = /^(?:send|sending|transfer) money(?: to (.*))?$/i

// Money sent to a person or with no more said, not "to mom via zelle" or "to
// western union": those are other services, by name or run together.
function sentToSomeone(catalog: Terms, input: string): boolean {
  const said = SENDING.exec(input.trim())
  if (!said) return false
  const to = ` ${normalizeMerchantName(said[1] ?? '')} `
  return !(catalog.purchaseTerms?.cash_like.kinds ?? []).some((kind) =>
    kind.names.some((name) => {
      const words = normalizeMerchantName(name)
      return (
        to.includes(` ${words} `) ||
        to.includes(` ${words.replaceAll(' ', '')} `)
      )
    }),
  )
}

const termsOf = (catalog: Pick<Catalog, 'perks'>): GiftCardTerm[] =>
  catalog.perks?.purchase_words?.gift_cards.terms ?? []

// Whether a card's term covers the gift card typed: null when the words
// leave it open (whose it is, or how it's bought).
function covers(
  term: GiftCardTerm,
  { giftCard, merchantId, channel = null }: Sold,
): boolean | null {
  if (!giftCard) return false
  if (term.stores && (merchantId === null || !term.stores.includes(merchantId)))
    return false
  const { how, own, of } = giftCard
  if (term.where) {
    if (how === undefined && channel === 'in_store') return false
    if (term.where === 'web' && how === 'app') return false
    if (how === undefined && (term.where === 'web' || channel === null))
      return null
  }
  return !term.of || own || term.of.some((w) => ` ${of} `.includes(` ${w} `))
    ? true
    : null
}

const cashLikeTerms = (catalog: Terms, kind: string) =>
  (catalog.purchaseTerms?.cash_like.terms ?? []).flatMap((t) => {
    const evidence = t.evidence.filter((e) => e.kinds.includes(kind))
    return evidence.length > 0 ? [{ card: t.card, evidence }] : []
  })

export function saidTerms(
  catalog: Terms,
  merchant: Sold,
): SaidTerms | undefined {
  if (!merchant.giftCard && !merchant.cashLike) return undefined
  const found: SaidTerms = {
    nothing: new Set(),
    sent:
      merchant.cashLike?.kind === 'sending-money' &&
      (merchant.cashLike.through === 'paypal' ||
        sentToSomeone(catalog, merchant.input ?? '')),
    unpaid: new Set(),
    open: new Map(),
    credits: new Set(),
  }
  for (const t of termsOf(catalog)) {
    const covered = covers(t, merchant)
    if (covered === false) continue
    const key = termKey(t.card, t.rule ?? t.credit ?? null)
    if (t.credit !== undefined) found.credits.add(key)
    else if (covered === null) found.open.set(key, t.note ?? '')
    else if (t.rule === undefined) found.nothing.add(t.card)
    else found.unpaid.add(key)
  }
  if (merchant.giftCard)
    for (const c of catalog.purchaseTerms?.credits_without_gift_cards ?? [])
      for (const id of c.credits) found.credits.add(termKey(c.card, id))
  if (merchant.cashLike)
    for (const t of cashLikeTerms(catalog, merchant.cashLike.kind))
      found.nothing.add(t.card)
  return found
}

// Cards that earn nothing on a purchase because of what it is don't count it
// toward their welcome bonus either.
export const earnsNothingOn = (
  catalog: Terms,
  merchant: Sold,
  cardId: string,
): boolean => saidTerms(catalog, merchant)?.nothing.has(cardId) === true

// Whether a gift card counts toward a card's spend milestone.
export const milestoneCounts = (
  catalog: Terms,
  merchant: Sold,
  cardId: string,
  milestoneId: string,
): boolean =>
  merchant.cashLike
    ? !earnsNothingOn(catalog, merchant, cardId)
    : !merchant.giftCard ||
      !(catalog.purchaseTerms?.milestones_without_gift_cards ?? []).some(
        (m) => m.card === cardId && m.milestones.includes(milestoneId),
      )

// The issuer's words behind what a card earns because of what was typed: a
// gift card its terms leave out, or its rate at a store inside its own.
export function termQuote(
  catalog: Terms,
  merchant: Sold & Pick<MerchantResolution, 'inside'>,
  cardId: string,
  matchedRule: string | null,
): { quote: string; url: string } | null {
  const own = termsOf(catalog).filter(
    (t) =>
      t.card === cardId &&
      t.credit === undefined &&
      covers(t, merchant) === true,
  )
  const term =
    matchedRule === null && own.length > 0
      ? (own.find((t) => t.rule === undefined) ?? own[0])
      : merchant.inside?.cards.includes(cardId)
        ? catalog.perks?.purchase_words?.inside.find((i) => i.card === cardId)
        : undefined
  const kind = matchedRule === null ? merchant.cashLike?.kind : undefined
  const quote = (
    kind === undefined
      ? term
      : cashLikeTerms(catalog, kind).find((t) => t.card === cardId)
  )?.evidence[0]
  return quote ? { quote: quote.quote, url: quote.url } : null
}
