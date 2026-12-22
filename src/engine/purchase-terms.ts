import type { Catalog } from '../schema/catalog.ts'
import type { PurchaseKind, PurchaseTerm } from '../schema/perks.ts'
import type { MerchantResolution } from './types.ts'

type Said = Pick<
  MerchantResolution,
  'merchantId' | 'category' | 'channel' | 'said'
>

export type PurchaseTerms = {
  nothing: Set<string> // cards that earn nothing on it
  unpaid: Set<string> // `termKey`s of the rates not paid on it
  paid: Set<string> // `termKey`s of the rates the issuer says it earns
  // `termKey`s of the rates the words typed leave open, to what to know.
  open: Map<string, string>
  // Rates paid at a store because it's inside another: the other's id.
  hosted: Map<string, string>
}

export const termKey = (cardId: string, ruleId: string | null) =>
  `${cardId}/${ruleId ?? ''}`

export const purchaseKind = (
  catalog: Pick<Catalog, 'perks'>,
  merchant: Pick<MerchantResolution, 'said'>,
): PurchaseKind | undefined =>
  merchant.said &&
  catalog.perks?.purchase_words?.kinds.find((k) => k.id === merchant.said?.kind)

const within = (category: string | undefined, among: readonly string[]) =>
  among.some((c) => category === c || category?.startsWith(`${c}.`))

// Whether a card's term covers what was typed: null when the words leave it
// open (whose gift card it is, or whether it's bought online).
function covers(term: PurchaseTerm, at: Said): boolean | null {
  const { said, merchantId, category, channel } = at
  if (said?.kind !== term.kind) return false
  if (term.stores && (merchantId === null || !term.stores.includes(merchantId)))
    return false
  if (term.at !== undefined && term.at !== said.at) return false
  if (said.at !== null && term.not_at?.includes(said.at)) return false
  if (term.hosts && !within(said.in, term.hosts)) return false
  if (term.categories && !within(category, term.categories)) return false
  if (term.channel && channel !== null && channel !== term.channel) return false
  const named = term.of?.some((w) => ` ${said.of ?? ''} `.includes(` ${w} `))
  const whose = named === true ? 'own' : said.whose
  if (term.of && whose === 'other') return false
  if (term.others && whose === 'own') return false
  return (term.channel && channel === null) ||
    ((term.of ?? term.others) && whose === 'unclear')
    ? null
    : true
}

export function purchaseTerms(
  catalog: Pick<Catalog, 'perks'>,
  merchant: Said,
): PurchaseTerms | undefined {
  if (!merchant.said) return undefined
  const found: PurchaseTerms = {
    nothing: new Set(),
    unpaid: new Set(),
    paid: new Set(),
    open: new Map(),
    hosted: new Map(),
  }
  for (const t of catalog.perks?.purchase_words?.terms ?? []) {
    const covered = covers(t, merchant)
    if (covered === false) continue
    const key = termKey(t.card, t.rule ?? null)
    if (covered === null) found.open.set(key, t.note ?? '')
    else if (t.rule === undefined) found.nothing.add(t.card)
    else (t.pays ? found.paid : found.unpaid).add(key)
    if (covered && t.pays && t.at !== undefined) found.hosted.set(key, t.at)
  }
  return found
}

// The issuer's words behind what a card earns on this kind of purchase:
// nothing, a rate it does pay, or the rate it doesn't.
export function termQuote(
  catalog: Pick<Catalog, 'perks'>,
  merchant: Said,
  cardId: string,
  matchedRule: string | null,
): { quote: string; url: string } | null {
  if (!merchant.said) return null
  const own = (catalog.perks?.purchase_words?.terms ?? []).filter(
    (t) => t.card === cardId && covers(t, merchant) === true,
  )
  const term =
    matchedRule === null
      ? (own.find((t) => t.rule === undefined) ?? own.find((t) => !t.pays))
      : own.find((t) => t.pays && t.rule === matchedRule)
  const quote = term?.evidence[0]
  return quote ? { quote: quote.quote, url: quote.url } : null
}
