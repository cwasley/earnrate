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

type Resolve = (text: string) => MerchantResolution

const within = (category: string, among: readonly string[]) =>
  among.some((c) => category === c || category.startsWith(`${c}.`))

const sameFamily = (a: string, b: string) => within(a, [b]) || within(b, [a])

const kindsOf = (catalog: Catalog): PurchaseKind[] =>
  catalog.perks?.purchase_words?.kinds ?? []

const hasWords = (text: string, words: string) =>
  ` ${text} `.includes(` ${words} `)

const without = (text: string, words: string) =>
  ` ${text} `.replace(` ${words} `, ' ').trim()

// The longest of a kind's words in some text.
const wordsIn = (kind: PurchaseKind, text: string): string | undefined =>
  (kind.words ?? [])
    .filter((w) => hasWords(text, w))
    .sort((a, b) => b.length - a.length)[0]

const kindIn = (
  catalog: Catalog,
  text: string,
): { kind: PurchaseKind; words: string } | null => {
  for (const kind of kindsOf(catalog)) {
    const words = wordsIn(kind, text)
    if (words !== undefined) return { kind, words }
  }
  return null
}

const GIFT_CARDS = 'gift-cards'

// Words that say how, how much or how many, never whose gift card it is.
const SAYS_NOTHING = new Set(
  'a an the my our some any new and of buy buying get getting purchase purchasing pay paying store online app order e at from in inside for to through via on near me digital electronic physical plastic'.split(
    ' ',
  ),
)
const telling = (text: string) =>
  text
    .split(' ')
    .filter((w) => w.length > 1 && !/^[\d.]+$/.test(w) && !SAYS_NOTHING.has(w))
    .join(' ')

const LEAD =
  /^(?:(?:buy|buying|get|getting|purchase|purchasing|pay|paying|a|an|the|my|our|some|any|at|on|for|from|\d[\d.]*)\s+)+/

const ARTICLE = /^(?:(?:a|an|the|my|our)\s+)+/

// The store some text starts with.
const storeFirst = (catalog: Catalog, text: string) =>
  knownStore(catalog, text) ?? knownStore(catalog, text.replace(ARTICLE, ''))

// Every way to split text at one of some words, the last first.
function splits(text: string, at: RegExp): { thing: string; name: string }[] {
  return [...text.matchAll(at)]
    .map((m) => ({
      thing: text.slice(0, m.index).trim(),
      name: text.slice(m.index + m[0].length).trim(),
    }))
    .filter((s) => s.name !== '')
    .reverse()
}

const SOLD_AT = / (?:at|from|in|inside|through|thru|via|on)(?= )/g
const BOUGHT_FOR = / (?:for|to)(?= )/g

// Whose gift card the words around the kind's name: the store's own when
// none are left, another's when they name a store earnrate knows.
function whoseCard(
  catalog: Catalog,
  storeId: string | null,
  before: string,
  after: string,
): { of: string; whose: 'own' | 'other' | 'unclear' } {
  const all = kindsOf(catalog).flatMap((k) => k.words ?? [])
  const strip = (text: string) =>
    telling(all.reduce((t, w) => without(t, w), text))
  const slot = strip(before)
  const meant = splits(` ${after}`, BOUGHT_FOR)[0]?.name ?? ''
  const of = `${slot} ${strip(after)}`.trim()
  const names = (text: string) => {
    const words = text.split(' ')
    return words.some((_, i) => {
      const id = knownStore(catalog, words.slice(i).join(' '))?.merchant.id
      return id !== undefined && id !== storeId
    })
  }
  return {
    of,
    whose:
      names(slot) || (meant !== '' && names(meant))
        ? 'other'
        : slot === ''
          ? 'own'
          : 'unclear',
  }
}

// "Delta gift card", "$50 target gift card", "prescription from walgreens",
// "visa gift card at kroger": the store that sells it, wherever it's named.
function boughtKind(
  catalog: Catalog,
  typed: string,
  found: MerchantResolution,
  resolve: Resolve,
  kind: PurchaseKind,
  words: string,
): MerchantResolution {
  const brands = (catalog.perks?.purchase_words?.terms ?? []).flatMap(
    (t) => t.of ?? [],
  )
  const others = brands.reduce(without, telling(without(typed, words)))
  const at =
    splits(typed, SOLD_AT)
      .filter((s) => hasWords(s.thing, words))
      .map((s) => storeFirst(catalog, s.name))
      .find((store) => store !== null) ??
    storeFirst(catalog, typed) ??
    storeFirst(catalog, typed.replace(LEAD, '')) ??
    storeFirst(catalog, others) ??
    splits(typed, BOUGHT_FOR)
      .map((s) => storeFirst(catalog, s.name))
      .find((store) => store !== null)
  const store = at ? resolve(at.key) : found
  if (kind.id !== GIFT_CARDS) {
    if (!at || store.merchantId === null) return found
    // "Prescriptions at Kroger" is Kroger Pharmacy, a store of its own.
    const counter = resolve(`${at.key} ${kind.words?.[0] ?? words}`)
    if (counter.merchantId !== store.merchantId)
      return { ...counter, input: found.input }
  }
  const rest = at ? without(typed, at.key) : typed
  const cut = ` ${rest} `.indexOf(` ${words} `)
  return {
    ...store,
    input: found.input,
    ...(found.channelWords && {
      channelWords: found.channelWords,
      channel: found.channel,
    }),
    said: {
      words,
      kind: kind.id,
      at: null,
      ...(kind.id === GIFT_CARDS &&
        whoseCard(
          catalog,
          store.merchantId,
          rest.slice(0, Math.max(0, cut)),
          rest.slice(cut + words.length),
        )),
    },
  }
}

// "Near me", "store": words after a store's name that keep it that store.
const SAME_PLACE =
  /^(?:(?:stores?|supermarkets?|hotels?|resorts?|supercenter|near me|nearby)\s*)*$/

// The place named after "in" or "at". A hotel or a park has to be all
// that's named: "in hilton head" is a town.
function placeAfter(
  catalog: Catalog,
  name: string,
): { store: Merchant | null; category: string } | null {
  const at = storeFirst(catalog, name)
  if (at) {
    const { merchant, key } = at
    const rest = name.slice(name.indexOf(key) + key.length).trim()
    return within(merchant.category, ['travel', 'entertainment', 'gas']) &&
      !SAME_PLACE.test(rest)
      ? null
      : { store: merchant, category: merchant.category }
  }
  const category = findCategory(
    catalog,
    name.replace(ARTICLE, '').replace(/\s+(?:near me|nearby)$/, ''),
  )
  return category === null ? null : { store: null, category }
}

const INSIDE = / (?:in|inside|at|within)(?= )/g
const BILLED =
  /^(?:(?:billed|paid|bought|purchased)\s+)?(?:through|thru|via|by|on)\s+(?:my\s+)?(.+?)(?:\s+(?:account|bill|billing))?$/

// A store of its own inside another ("starbucks in target"), or its bill
// paid through another company ("netflix through apple").
function besideAnother(
  catalog: Catalog,
  found: MerchantResolution,
  store: Merchant,
  words: string,
): MerchantResolution {
  const rest = { ...found }
  delete rest.place
  const online = onlineCategory(catalog, found.category)
  const inside = kindsOf(catalog).find((k) => k.beside === 'inside')
  const spot = splits(` ${words}`, INSIDE).at(-1)
  const at =
    spot && /^(?:located)?$/.test(spot.thing)
      ? placeAfter(catalog, spot.name)
      : null
  const beside = at ? null : knownStore(catalog, words, true)?.merchant
  const cards = (catalog.perks?.purchase_words?.terms ?? [])
    .filter(
      (t) =>
        t.at !== undefined &&
        t.at === (at?.store ?? beside)?.id &&
        t.stores?.includes(store.id) === true,
    )
    .map((t) => t.card)
  // "Starbucks target": side by side, only for a store a card's terms place
  // inside the other.
  const host =
    at ??
    (beside && cards.length > 0
      ? { store: beside, category: beside.category }
      : null)
  if (
    inside &&
    host &&
    !online &&
    !within(found.category, ['travel', 'gas', 'transit']) &&
    within(host.category, inside.hosts ?? []) &&
    !sameFamily(host.category, found.category)
  )
    return {
      ...rest,
      said: {
        words,
        kind: inside.id,
        at: host.store?.id ?? null,
        in: host.category,
        ...(cards.length > 0 && { cards }),
      },
    }
  const billed = kindsOf(catalog).find((k) => k.beside === 'biller')
  const name = BILLED.exec(words)?.[1]
  if (billed && name !== undefined && !(online && words.startsWith('on '))) {
    const known = billed.known_as?.[name]
    const biller =
      known === undefined
        ? knownStore(catalog, name, true)?.merchant
        : findMerchant(catalog, known)
    // Amazon Prime Video through Amazon is billed by its own company.
    if (
      biller &&
      biller.id !== store.id &&
      !hasWords(
        normalizeMerchantName(store.name),
        normalizeMerchantName(biller.name),
      )
    )
      return {
        ...rest,
        said: { words, kind: billed.id, at: biller.id },
      }
  }
  return found
}

// Words for a place to eat, not for a meal: "restaurant", not "lunch".
const EATING_PLACE =
  /\b(?:restaurants?|cafes?|coffee shops?|bars?|pubs?|diners?|eatery|dining)$/

// A kind of purchase before a place. "Groceries at Target" is Target, and
// "gas at Costco" Costco Gas; a restaurant in a hotel, or in a store, is a
// place of its own there.
function thingAt(
  catalog: Catalog,
  found: MerchantResolution,
  typed: string,
  resolve: Resolve,
): MerchantResolution {
  const words = catalog.perks?.purchase_words
  const inside = words?.kinds.find((k) => k.beside === 'inside')
  if (!words || !inside) return found
  for (const { thing, name } of splits(typed, THING_AT).reverse()) {
    const head = resolve(thing.replace(LEAD, ''))
    if (head.source !== 'category' || head.place) continue
    const at = placeAfter(catalog, name)
    if (!at) continue
    const { store, category } = at
    const key = store && storeFirst(catalog, name)?.key
    if (store && key) {
      if (store.kind !== undefined) return found
      const itself = { ...resolve(key), input: found.input }
      const counter = resolve(`${key} ${thing.replace(LEAD, '')}`)
      if (
        counter.source !== 'none' &&
        counter.merchantId !== store.id &&
        within(counter.category, [head.category])
      )
        return { ...counter, input: found.input }
      const own = found.source === 'none' && sameFamily(head.category, category)
      const sold =
        within(head.category, words.sold_in.things) &&
        within(category, words.sold_in.stores)
      if (own || (sold && !EATING_PLACE.test(thing))) return itself
    }
    if (
      !within(head.category, ['dining']) ||
      !within(category, inside.hosts ?? []) ||
      !(EATING_PLACE.test(thing) || within(category, ['travel.hotels']))
    )
      return found
    return {
      ...head,
      input: found.input,
      ...(store && {
        accepts: store.in_store?.accepts ?? store.accepts ?? head.accepts,
      }),
      said: {
        words: typed.slice(thing.length).trim(),
        kind: inside.id,
        at: store?.id ?? null,
        in: category,
      },
    }
  }
  return found
}

const THING_AT = / (?:in|inside|at|within|from)(?= )/g

// The page of a web address: "/gift-cards" on delta.com.
const PAGE = /^(?:https?:\/\/)?[^\s/?#]+\.[a-z]{2,}[/?#](\S+)$/i

// Reads the words typed with a place that change what's bought or where.
// Every other word leaves the answer as it was. `resolve` answers other text
// without reading them.
export function withSaid(
  catalog: Catalog,
  text: string,
  found: MerchantResolution,
  resolve: Resolve,
): MerchantResolution {
  if (
    kindsOf(catalog).length === 0 ||
    found.bookedThrough !== undefined ||
    found.place?.abroad === true
  )
    return found
  const store =
    found.merchantId === null
      ? undefined
      : findMerchant(catalog, found.merchantId)
  const page = PAGE.exec(text.trim())?.[1]
  if (page !== undefined) {
    const said = normalizeMerchantName(page.replace(/\W+/g, ' '))
    const by = kindIn(catalog, said)
    if (!store || !by) return found
    const cut = ` ${said} `.indexOf(` ${by.words} `)
    return {
      ...found,
      said: {
        words: by.words,
        kind: by.kind.id,
        at: null,
        ...(by.kind.id === GIFT_CARDS &&
          whoseCard(
            catalog,
            store.id,
            said.slice(0, cut),
            said.slice(cut + by.words.length),
          )),
      },
    }
  }
  const typed = normalizeMerchantName(text)
  if (knownStore(catalog, typed, true)) return found
  const by = kindIn(catalog, typed)
  if (by && !(found.source === 'category' && !found.place))
    return boughtKind(catalog, typed, found, resolve, by.kind, by.words)
  if (!store) return thingAt(catalog, found, typed, resolve)
  if (store.kind !== undefined) return found
  const name = [typed, typed.replace(LEAD, '')]
    .map((t) => ({ t, at: knownStore(catalog, t) }))
    .find(({ at }) => at?.merchant.id === store.id)
  const words = name?.at ? name.t.slice(name.at.key.length).trim() : ''
  return words === '' ? found : besideAnother(catalog, found, store, words)
}
