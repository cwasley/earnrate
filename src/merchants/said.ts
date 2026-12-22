import type { MerchantResolution } from '../engine/types.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Merchant } from '../schema/merchant.ts'
import type { PurchaseKind } from '../schema/perks.ts'
import {
  findCategory,
  findMerchant,
  knownStore,
  normalizeMerchantName,
  onlineCategory,
} from './resolve.ts'

const INSIDE = /^(?:in|inside|at|within)\s+(?:(?:a|an|the|my|our)\s+)?(.+)$/
const BILLED =
  /^(?:(?:billed|paid|bought|purchased)\s+)?(?:through|thru|via|by|on)\s+(?:my\s+)?(.+?)(?:\s+(?:account|bill|billing))?$/

// Words that name no other purchase: "verizon bill", "target store #1234".
const SAYS_NOTHING =
  /^(?:(?:stores?|shops?|locations?|online|website|app|orders?|purchases?|bills?|payments?|near me|nearby|[#\d]+)\s*)+$/

const sameFamily = (a: string, b: string) =>
  a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`)

const within = (category: string, among: readonly string[] | undefined) =>
  among?.some((c) => category === c || category.startsWith(`${c}.`)) === true

const purchaseKinds = (catalog: Catalog): PurchaseKind[] =>
  catalog.perks?.purchase_words?.kinds ?? []

const wordsIn = (kind: PurchaseKind, text: string): string | null =>
  (kind.words ?? [])
    .filter((w) => ` ${text} `.includes(` ${w} `))
    .sort((a, b) => b.length - a.length)[0] ?? null

const kindWords = (
  catalog: Catalog,
  text: string,
): { kind: PurchaseKind; words: string } | null => {
  for (const kind of purchaseKinds(catalog)) {
    const words = wordsIn(kind, text)
    if (words !== null) return { kind, words }
  }
  return null
}

const withKind = (
  found: MerchantResolution,
  kind: PurchaseKind,
  words: string,
  at: string | null,
  codesAs: string | undefined,
): MerchantResolution => {
  const rest = { ...found }
  delete rest.place
  return {
    ...rest,
    said: { words, kind: kind.id, at },
    bookedVia: [],
    confidence: found.confidence === 'low' ? 'low' : 'medium',
    ambiguity:
      codesAs === undefined || sameFamily(codesAs, found.category)
        ? found.ambiguity
        : {
            mayCodeAs: [
              ...new Set([...(found.ambiguity?.mayCodeAs ?? []), codesAs]),
            ],
            note: [found.ambiguity?.note, kind.note]
              .filter((n) => n !== undefined)
              .join(' '),
          },
  }
}

// Store cards that work at `store` only because it's inside `host`.
const cardsInside = (catalog: Catalog, store: string | null, host: string) =>
  (catalog.perks?.purchase_words?.terms ?? [])
    .filter(
      (t) =>
        t.at === host && store !== null && t.stores?.includes(store) === true,
    )
    .map((t) => t.card)

function insideAnother(
  catalog: Catalog,
  found: MerchantResolution,
  words: string,
): MerchantResolution | null {
  const kind = purchaseKinds(catalog).find((k) => k.beside === 'inside')
  const name = INSIDE.exec(words)?.[1]
  if (!kind || name === undefined || onlineCategory(catalog, found.category))
    return null
  const host = knownStore(catalog, name)?.merchant
  const category = host?.category ?? findCategory(catalog, name)
  if (
    category === null ||
    !within(category, kind.hosts) ||
    sameFamily(category, found.category)
  )
    return null
  const at = host?.id ?? null
  const inside = withKind(found, kind, words, at, category)
  const cards = at === null ? [] : cardsInside(catalog, found.merchantId, at)
  return inside.said && cards.length > 0
    ? { ...inside, said: { ...inside.said, cards } }
    : inside
}

function billedByAnother(
  catalog: Catalog,
  found: MerchantResolution,
  words: string,
): MerchantResolution | null {
  const kind = purchaseKinds(catalog).find((k) => k.beside === 'biller')
  const name = BILLED.exec(words)?.[1]
  if (!kind || name === undefined) return null
  const known = kind.known_as?.[name]
  const biller =
    known === undefined
      ? knownStore(catalog, name, true)?.merchant
      : findMerchant(catalog, known)
  return !biller || biller.id === found.merchantId
    ? null
    : withKind(found, kind, words, biller.id, undefined)
}

// Whose gift card it is, when not the store's own: "visa gift card".
function ofWhose(found: MerchantResolution, words: string): MerchantResolution {
  const of = ` ${words} `.replace(` ${found.said?.words ?? ''} `, ' ').trim()
  return found.said && of !== ''
    ? { ...found, said: { ...found.said, of } }
    : found
}

// What the words after a store's name say about the purchase. One kind of
// store named after another ("ikea restaurant") may post as that kind, and
// any other store's name leaves the answer unsure. Words earnrate can't
// place are kept, so the answer says it didn't use them (`resolveTyped`).
function afterStore(
  catalog: Catalog,
  found: MerchantResolution,
  store: Merchant,
  words: string,
): MerchantResolution {
  const byWords = kindWords(catalog, words)
  const own = byWords ? findCategory(catalog, byWords.words) : null
  if (byWords && (own === null || !sameFamily(own, found.category)))
    return ofWhose(
      withKind(
        found,
        byWords.kind,
        byWords.words,
        null,
        byWords.kind.may_code_as,
      ),
      words,
    )
  const beside =
    insideAnother(catalog, found, words) ??
    billedByAnother(catalog, found, words)
  if (beside) return beside
  if (SAYS_NOTHING.test(words)) return found
  const category = findCategory(catalog, words)
  if (category !== null) {
    const counter = purchaseKinds(catalog).find((k) =>
      within(category, k.counters),
    )
    if (counter && !sameFamily(category, found.category))
      return withKind(found, counter, words, null, category)
    if (sameFamily(category, found.category)) return found
  }
  if (found.place) return found
  const other = knownStore(catalog, words, true)?.merchant
  const another =
    other !== undefined &&
    other.id !== store.id &&
    !sameFamily(other.category, found.category)
  return {
    ...found,
    said: { words, kind: null, at: another ? other.id : null },
    confidence:
      another && found.confidence === 'high' ? 'medium' : found.confidence,
  }
}

// "gift card at kroger", "prescription from target": the store comes last.
const THING_THEN_STORE = /^(.+?)\s+(?:at|from|in|for)\s+(?:the\s+)?(.+)$/

// Reads the words typed with a place that its name doesn't account for.
// `resolve` answers other text the way the whole text was.
export function withSaid(
  catalog: Catalog,
  text: string,
  found: MerchantResolution,
  resolve: (text: string) => MerchantResolution,
): MerchantResolution {
  if (
    purchaseKinds(catalog).length === 0 ||
    found.bookedThrough !== undefined ||
    found.place?.abroad === true
  )
    return found
  const store =
    found.merchantId === null
      ? undefined
      : findMerchant(catalog, found.merchantId)
  const read = (words: string) =>
    !store || store.kind !== undefined || within(store.category, SKIPPED)
      ? found
      : afterStore(catalog, found, store, words)
  const page = PAGE.exec(text.trim())?.[1]
  const onPage =
    page === undefined
      ? null
      : kindWords(catalog, normalizeMerchantName(page.replace(/\W+/g, ' ')))
  if (onPage) return read(onPage.words)
  const typed = normalizeMerchantName(text)
  if (knownStore(catalog, typed, true)) return found
  const flipped = THING_THEN_STORE.exec(typed)
  if (flipped) {
    const [, thing = '', name = ''] = flipped
    const at = knownStore(catalog, name)
    const swapped = at ? resolve(`${at.key} ${thing}`) : null
    if (swapped && kindWords(catalog, thing))
      return { ...swapped, input: found.input }
    if (
      found.source === 'none' ||
      (found.source === 'category' && found.place)
    ) {
      // "gas at costco" is Costco Gas, a place of its own.
      if (swapped && swapped.merchantId !== at?.merchant.id)
        return { ...swapped, input: found.input }
      const head = resolve(thing)
      const inside =
        head.source === 'category' && head.said === undefined
          ? insideAnother(
              catalog,
              { ...head, input: found.input },
              typed.slice(thing.length).trim(),
            )
          : null
      if (inside) return inside
    }
  }
  if (found.source === 'none') {
    const kind = kindWords(catalog, typed)
    return kind
      ? withKind(found, kind.kind, kind.words, null, undefined)
      : found
  }
  if (!store) return found
  const words = wordsAfter(catalog, typed, store.id, found.channelWords)
  return words === null ? found : read(words)
}

// The page of a web address: "/gift-cards" on delta.com.
const PAGE = /^(?:https?:\/\/)?[^\s/]+\.[a-z]{2,}\/(\S+)$/i

// Cruise words ("onboard", "deposit") are read in resolve.ts.
const SKIPPED = ['travel.cruise', 'cruise_onboard']

const LEAD = /^(?:(?:pay|paying|a|an|the|my|any|some|our|your|at|on|for)\s+)+/

function wordsAfter(
  catalog: Catalog,
  typed: string,
  id: string,
  channelWords: string | undefined,
): string | null {
  const channel = normalizeMerchantName(channelWords ?? '')
  const said =
    channel !== '' && typed.endsWith(` ${channel}`)
      ? typed.slice(0, -channel.length).trim()
      : typed
  for (const text of [said, said.replace(LEAD, '')]) {
    const known = knownStore(catalog, text)
    if (known?.merchant.id !== id) continue
    const words = text.slice(known.key.length).trim()
    return words === '' ? null : words
  }
  return null
}
