import type { Card, Rule } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Merchant } from '../schema/merchant.ts'
import type { WalletCard } from '../schema/wallet.ts'
import { pickedCategories } from './evaluate.ts'
import { inEffect } from './periods.ts'
import { merchantFamily, onlineCategory } from '../merchants/resolve.ts'
import type { Channel, MerchantResolution } from './types.ts'

// A rule's `named` lists: stores the issuer names as examples of where the
// rule pays (`earning`) or doesn't (`not_earning`).
export const NAMED_LISTS = ['earning', 'not_earning'] as const
export type NamedList = (typeof NAMED_LISTS)[number]

// The evidence id a list's quotes go under: `us-supermarkets.earning`.
export const namedKey = (ruleId: string, list: NamedList) => `${ruleId}.${list}`

// Issuers spell names their own way ("BJ's Club", "7Eleven", "P.F. Chang's"),
// so names compare by letters and digits only, and a name has to fill whole
// words of the quote: "Kroger" is in "Kroger Fuel Center", "Shell" isn't in
// "Shellfish".
const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9&]/g, '')
const quoteWords = (quote: string) =>
  quote
    .toLowerCase()
    .split(/[^a-z0-9&]+/)
    .filter((w) => w !== '')

type Named = Pick<Merchant, 'name' | 'aliases'>
// Where a store's names appear in a quote, as [first word, last word].
type Span = [number, number]

function nameSpans(words: string[], merchant: Named): Span[] {
  const names = [merchant.name, ...merchant.aliases]
    .map(compact)
    .filter((n) => n !== '')
  const spans: Span[] = []
  for (let i = 0; i < words.length; i++) {
    let run = ''
    for (let j = i; j < words.length; j++) {
      run += words[j] ?? ''
      if (names.includes(run)) spans.push([i, j])
      if (!names.some((n) => n.startsWith(run))) break
    }
  }
  return spans
}

export const quoteNames = (quote: string, merchant: Named) =>
  nameSpans(quoteWords(quote), merchant).length > 0

// The words in a quote that name the store and not a longer name around
// them: "XFINITY MOBILE" names Xfinity Mobile, not Comcast Xfinity.
export function quoteNamesAlone(
  quote: string,
  merchant: Named,
  others: readonly Named[],
): Span[] {
  const words = quoteWords(quote)
  const longer = others.flatMap((m) => nameSpans(words, m))
  return nameSpans(words, merchant).filter(
    ([a, b]) => !longer.some(([c, d]) => c <= a && b <= d && d - c > b - a),
  )
}

// The stores a quote names, in its order and in its own spelling ("Pick'n
// Save"), the longest name winning where names overlap.
export function namesInQuote<M extends Named>(
  quote: string,
  merchants: readonly M[],
): { merchant: M; text: string }[] {
  const at: { start: number; end: number }[] = []
  const pattern = /[a-z0-9&]+/gi
  for (let m = pattern.exec(quote); m !== null; m = pattern.exec(quote))
    at.push({ start: m.index, end: m.index + m[0].length })
  const words = quoteWords(quote)
  const found = merchants
    .flatMap((merchant) =>
      nameSpans(words, merchant).map(([a, b]) => ({ merchant, a, b })),
    )
    .sort((x, y) => y.b - y.a - (x.b - x.a) || x.a - y.a)
  const kept: typeof found = []
  for (const f of found)
    if (
      !kept.some((k) => f.a <= k.b && k.a <= f.b) &&
      !kept.some((k) => k.merchant === f.merchant)
    )
      kept.push(f)
  return kept
    .sort((x, y) => x.a - y.a)
    .map(({ merchant, a, b }) => ({
      merchant,
      text: quote
        .slice(at[a]?.start ?? 0, at[b]?.end ?? quote.length)
        .concat(
          quote.slice(at[b]?.end ?? quote.length).startsWith('+') ? '+' : '',
        ),
    }))
}

export type Naming = { card: Card; rule: Rule; list: NamedList }

// Every rule in effect on `date` whose issuer names the store in a list.
export function namings(
  cards: readonly Card[],
  merchantId: string,
  date: string,
): Naming[] {
  return cards.flatMap((card) =>
    card.rules
      .filter((rule) => inEffect(rule, date))
      .flatMap((rule) =>
        NAMED_LISTS.filter((list) =>
          rule.named?.[list]?.includes(merchantId),
        ).map((list) => ({ card, rule, list })),
      ),
  )
}

// Whether the rule a card earns by here is one whose issuer names the store
// as counting as the store's own category.
export const namesAsItsCategory = (
  rule: Rule | null | undefined,
  merchant: MerchantResolution,
  card?: Pick<Card, 'choices' | 'rules'>,
): boolean => {
  if (merchant.merchantId === null || !rule) return false
  // A membership tier's rule pays on the same purchases as the rule the
  // issuer's list is recorded on.
  const same = JSON.stringify(rule.match)
  const named =
    rule.named ??
    card?.rules.find(
      (r) => r.named !== undefined && JSON.stringify(r.match) === same,
    )?.named
  if (!(named?.earning?.includes(merchant.merchantId) ?? false)) return false
  if (rule.match.categories?.includes(merchant.category)) return true
  // A rule paying on a pick names the store as one of an option's categories.
  const choice = card?.choices.find((c) => c.id === rule.match.choice)
  return Object.values(choice?.options ?? {}).some((o) =>
    o.categories.includes(merchant.category),
  )
}

// The issuers that name the store as counting as its category, each with the
// cards in an answer that earn by such a rule, by name.
export function namedBy(
  catalog: Catalog,
  merchant: MerchantResolution,
  earning: { card: Card; rule: Rule | null | undefined; name: string }[],
): { issuer: string; cards: string[] }[] {
  const byIssuer = new Map<string, string[]>()
  for (const { card, rule, name } of earning)
    if (namesAsItsCategory(rule, merchant, card))
      byIssuer.set(card.issuer, [...(byIssuer.get(card.issuer) ?? []), name])
  return [...byIssuer].map(([id, cards]) => ({
    issuer: catalog.issuers.find((i) => i.id === id)?.name ?? id,
    cards,
  }))
}

const NEGATION =
  /\b(not|no|don't|doesn't|aren't|isn't|excludes?|excluded|excluding|except)\b/i

// The items of a list in a sentence, as compact words, minus a leading "not"
// or "the": "Bakeries, caterers, meal kit delivery and …" gives "bakeries",
// "caterers", "mealkitdelivery", …
const listItems = (sentence: string) =>
  sentence
    .split(/,|;|\band\b|\bor\b/i)
    .map((item) =>
      compact(item.trim().replace(/^(not|no|the|including|such as)\s+/i, '')),
    )
    .filter((item) => item !== '')

// One category inside the other, or the same: "dining" and "dining.caterer".
const related = (a: string, b: string) =>
  a === b || b.startsWith(`${a}.`) || a.startsWith(`${b}.`)

// The rule in effect whose issuer leaves this purchase out in so many words,
// though its card doesn't pay it here: the store on its `not_earning` list,
// or the purchase's category as an item of a list in a sentence of the
// rule's note or quotes that says "not" ("Bakeries, caterers, meal kit
// delivery and gift card merchants don't count as dining"). Only a rule the
// cardholder could have expected here counts: not one paid on the other
// channel (online grocery, for a purchase not said to be online), not one
// paid only at other stores it names (Peloton, at Lululemon), and for a
// rule on picked categories, only a current pick the store is left out of
// or whose categories hold the purchase's; with no wallet, none. Null
// without one.
export function leftOutBy(
  catalog: Catalog,
  card: Card,
  merchant: MerchantResolution,
  date: string,
  channel: Channel | null,
  held: WalletCard | null,
): Rule | null {
  const category = catalog.categories.find((c) => c.id === merchant.category)
  const names = category
    ? [category.name, ...category.aliases].map(compact).filter((n) => n !== '')
    : []
  const online = (categories: string[]) =>
    categories.some((c) => onlineCategory(catalog, c))
  const otherChannel = (r: Rule) =>
    channel === 'online'
      ? r.channel === 'in_store'
      : r.channel === 'online' || online(r.match.categories ?? [])
  const picked = held ? pickedCategories(card, held, date).picked : null
  const store = merchant.merchantId
  // For a rule on picked categories, the picks it stands for here.
  const picks = (r: Rule, fromStore: boolean) => {
    const choice = r.match.choice
    if (choice === undefined) return true
    const options = (picked?.get(choice)?.options ?? []).filter(
      (o) => !online(o.coverage.categories) || channel === 'online',
    )
    if (fromStore) {
      const pick = r.named?.picks?.[store ?? '']
      return pick === undefined
        ? options.length > 0
        : options.some((o) => o.id === pick)
    }
    return options.some((o) =>
      o.coverage.categories.some((c) => related(c, merchant.category)),
    )
  }
  const rules = card.rules.filter(
    (r) => inEffect(r, date) && r.rate > card.base_rate && !otherChannel(r),
  )
  const named = rules.find(
    (r) =>
      store !== null &&
      r.named?.not_earning?.includes(store) === true &&
      picks(r, true),
  )
  if (named) return named
  if (names.length === 0 || merchant.category === 'other') return null
  const family = merchantFamily(catalog, store)
  // A rule paid only at stores it names (Peloton) says nothing about others.
  const reaches = (r: Rule) =>
    r.match.categories !== undefined ||
    r.match.choice !== undefined ||
    r.match.mccs !== undefined ||
    r.match.any === true ||
    (r.match.merchants ?? []).some((m) => family.includes(m))
  return (
    rules.find(
      (r) =>
        reaches(r) &&
        picks(r, false) &&
        [
          r.note ?? '',
          ...card.evidence.filter((e) => e.rule === r.id).map((e) => e.quote),
        ]
          .flatMap((text) => text.split(/(?<=[.!?])\s+/))
          .some(
            (sentence) =>
              NEGATION.test(sentence) &&
              listItems(sentence).some((item) => names.includes(item)),
          ),
    ) ?? null
  )
}
