import type { Catalog } from '../schema/catalog.ts'
import type { PurchaseKind, PurchaseTerm } from '../schema/perks.ts'
import type { MerchantResolution } from './types.ts'

export type PurchaseTerms = {
  nothing: Set<string> // cards that earn nothing on it
  unpaid: Set<string> // `termKey`s of the rates not paid on it
  paid: Set<string> // `termKey`s of the rates the issuer says it earns
  // Rates paid at a store because it's inside another: the other's id.
  hosted: Map<string, string>
}

export const termKey = (cardId: string, ruleId: string) => `${cardId}/${ruleId}`

export const purchaseKind = (
  catalog: Pick<Catalog, 'perks'>,
  merchant: MerchantResolution,
): PurchaseKind | undefined =>
  merchant.said?.kind == null
    ? undefined
    : catalog.perks?.purchase_words?.kinds.find(
        (k) => k.id === merchant.said?.kind,
      )

// The card terms on file for the kind of purchase typed with the store.
export function termsFor(
  catalog: Pick<Catalog, 'perks'>,
  merchant: Pick<MerchantResolution, 'merchantId' | 'category' | 'said'>,
): PurchaseTerm[] {
  const { said, merchantId, category } = merchant
  if (said?.kind == null) return []
  return (catalog.perks?.purchase_words?.terms ?? []).filter(
    (t) =>
      t.kind === said.kind &&
      (t.stores === undefined
        ? t.at === undefined || t.at === merchantId
        : t.at === said.at &&
          merchantId !== null &&
          t.stores.includes(merchantId)) &&
      (t.of === undefined || said.of === undefined || t.of.includes(said.of)) &&
      (t.categories?.some(
        (c) => category === c || category.startsWith(`${c}.`),
      ) ??
        true),
  )
}

export function purchaseTerms(
  catalog: Pick<Catalog, 'perks'>,
  merchant: MerchantResolution,
): PurchaseTerms | undefined {
  const terms = termsFor(catalog, merchant)
  if (terms.length === 0) return undefined
  const keys = (pays: boolean) =>
    new Set(
      terms.flatMap((t) =>
        t.pays === pays && t.rule !== undefined
          ? [termKey(t.card, t.rule)]
          : [],
      ),
    )
  return {
    nothing: new Set(
      terms.flatMap((t) => (!t.pays && t.rule === undefined ? [t.card] : [])),
    ),
    unpaid: keys(false),
    paid: keys(true),
    hosted: new Map(
      terms.flatMap((t) =>
        t.at !== undefined && t.rule !== undefined
          ? [[termKey(t.card, t.rule), t.at] as const]
          : [],
      ),
    ),
  }
}

// The issuer's words behind what a card earns on this kind of purchase:
// nothing, a rate it does pay, or the rate it doesn't.
export function termQuote(
  catalog: Pick<Catalog, 'perks'>,
  merchant: Pick<MerchantResolution, 'merchantId' | 'category' | 'said'>,
  cardId: string,
  matchedRule: string | null,
): { quote: string; url: string } | null {
  const own = termsFor(catalog, merchant).filter((t) => t.card === cardId)
  const term =
    matchedRule === null
      ? (own.find((t) => t.rule === undefined) ?? own.find((t) => !t.pays))
      : own.find((t) => t.pays && t.rule === matchedRule)
  return term?.evidence[0] ?? null
}

// What an answer says about the kind of purchase typed with the store. One
// that may post as another kind of store is said with the store's other
// codes (`MerchantResolution.ambiguity`).
export function purchaseKindLines(
  catalog: Pick<Catalog, 'perks'>,
  merchant: MerchantResolution,
): string[] {
  const kind = purchaseKind(catalog, merchant)
  return kind === undefined || merchant.ambiguity?.note.includes(kind.note)
    ? []
    : [kind.note]
}
