import type { Catalog } from '../schema/catalog.ts'
import type { Merchant } from '../schema/merchant.ts'
import type { ExtraWords, PurchaseWords } from '../schema/perks.ts'
import {
  findCategory,
  knownStore,
  normalizeMerchantName,
  type Found,
} from './resolve.ts'
import { STATE_CODE, STATE_NAME } from './states.ts'

type Kind = ExtraWords['kinds'][number]
type Meaning = Kind | 'plain' | 'departments' | 'goods' | 'cities'
type Meanings = { of: Map<string, Meaning>; longest: number }

const meanings = new WeakMap<ExtraWords, Meanings>()

function meaningsOf(extra: ExtraWords): Meanings {
  const known = meanings.get(extra)
  if (known) return known
  const of = new Map<string, Meaning>()
  for (const list of ['plain', 'departments', 'goods', 'cities'] as const)
    for (const w of extra[list]) of.set(w, list)
  for (const kind of extra.kinds) for (const w of kind.words) of.set(w, kind)
  const longest = Math.max(...[...of.keys()].map((w) => w.split(' ').length))
  const built = { of, longest }
  meanings.set(extra, built)
  return built
}

const within = (category: string, among: readonly string[]) =>
  among.some((c) => category === c || category.startsWith(`${c}.`))

const codesAs = (store: Merchant) => [
  store.category,
  ...(store.ambiguity?.may_code_as ?? []),
]

// Whether a kind of purchase is one the store is for or sells.
const sells = (
  { sold_in }: PurchaseWords,
  store: Merchant,
  category: string | null,
) =>
  category !== null &&
  codesAs(store).some(
    (c) =>
      c.split('.')[0] === category.split('.')[0] ||
      sold_in.some((s) => within(category, s.things) && within(c, s.stores)),
  )

const brandWords = new WeakMap<Catalog, Map<string, Set<string>>>()

// Words of a store's names, and of the cards, points, memberships and credits
// named after it: "delta skymiles", "uber cash".
function ownWords(catalog: Catalog, store: Merchant): Set<string> {
  const known = brandWords.get(catalog) ?? new Map<string, Set<string>>()
  brandWords.set(catalog, known)
  const cached = known.get(store.id)
  if (cached) return cached
  const names = [store.name, ...store.aliases].map(normalizeMerchantName)
  const branded = [
    ...catalog.cards.flatMap((c) => [c.name, ...c.credits.map((k) => k.id)]),
    ...catalog.currencies.map((c) => c.name),
    ...catalog.memberships.map((m) => m.name),
  ]
    .map(normalizeMerchantName)
    .filter((n) => names.some((own) => ` ${n} `.includes(` ${own} `)))
  const words = new Set([...names, ...branded].flatMap((n) => n.split(' ')))
  known.set(store.id, words)
  return words
}

// What follows a store number is where the store is. Three digits are as often
// part of a name ("Delta 360 Plumbing").
const STORE_NUMBER = /\d{4}/

// Whether the words after a store's name all fit it, so the answer can be
// sure. It never decides which store it is. Words after another store's name
// can be that store's: "uber eats cvs pharmacy".
export function fitsStore(
  catalog: Catalog,
  { key, merchant: store }: Found,
  query: string,
): boolean {
  const bought = catalog.perks?.purchase_words
  const extra = bought?.extra_words
  const rest = query.slice(key.length).trim()
  if (!extra || rest === '' || extra.sellers.includes(store.id)) return true
  const { of, longest } = meaningsOf(extra)
  const said = rest.split(' ').map((w) => w.replace(/\.+$/, ''))
  const end = said.findIndex(
    (w, i) =>
      STORE_NUMBER.test(w) ||
      extra.stops.includes(w) ||
      extra.stops.includes(said.slice(i, i + 2).join(' ')),
  )
  const words = end === -1 ? said : said.slice(0, end)
  const phrases = (at: number) =>
    Array.from({ length: Math.min(longest, words.length - at) }, (_, n) =>
      words.slice(at, at + n + 1).join(' '),
    )
  // "Hilton Head" is a town.
  if (phrases(0).some((p) => of.get(`${key} ${p}`) === 'cities')) return false

  const named = [store]
  const has = ({ stores = [], counter }: Kind) =>
    named.some(
      (m) =>
        (counter && within(m.category, extra.counters)) ||
        // A store of any kind of travel has each kind of it.
        codesAs(m).some(
          (c) => within(c, stores) || stores.some((s) => within(s, [c])),
        ),
    )
  const sellsGoods = () =>
    named.some((m) => within(m.category, extra.goods_stores))
  // Undefined for words earnrate can't place.
  const fits = (text: string): boolean | undefined => {
    const means = of.get(text)
    if (means === 'plain' || means === 'cities') return true
    if ((means === 'goods' || means === 'departments') && sellsGoods())
      return true
    if (named.some((m) => ownWords(catalog, m).has(text))) return true
    if (typeof means === 'object') return has(means)
    const category = findCategory(catalog, text)
    if (named.some((m) => sells(bought, m, category))) return true
    const another = knownStore(catalog, text, true)
    if (another === null) return undefined
    named.push(another.merchant)
    return true
  }

  const located = within(store.category, extra.located)
  const read = words.map(
    (w, i) =>
      located ||
      w.length < 3 ||
      /[\d.]/.test(w) ||
      (w.length === 3 && /\d/.test(said[i + 1] ?? '')),
  )
  for (let at = 0; at < words.length;) {
    const from = at++
    for (const text of phrases(from).reverse()) {
      const fit = fits(text)
      if (fit === undefined) continue
      at = from + text.split(' ').length
      const vouches = of.get(text) === 'goods' && sellsGoods()
      read.fill(fit, vouches ? 0 : from, at)
      break
    }
  }
  readPlaces(words, read, extra)
  return read.every(Boolean)
}

// Marks the words that say where a store is: "old church rd", "floral park",
// "smo 10234", and before a state, "glenview il".
function readPlaces(
  words: string[],
  read: boolean[],
  { streets, place_starts, place_ends }: ExtraWords,
) {
  const last = words.length - 1
  words.forEach((word, i) => {
    if (streets.includes(word) && !(i === last && STATE_CODE.test(word)))
      read.fill(true, Math.max(i - 2, 0), i + 1)
    else if (place_ends.includes(word) && i > 0) read.fill(true, i - 1, i + 1)
    else if (place_starts.includes(word) && i < last) read.fill(true, i, i + 2)
    else if (STATE_NAME.test(words.slice(i, i + 2).join(' ')))
      read.fill(true, i, i + 2)
    else if (STATE_NAME.test(word)) read[i] = true
  })
  const state = words.findLastIndex((w) => STATE_CODE.test(w))
  if (state === -1 || !read.slice(state + 1).every(Boolean)) return
  read[state] = true
  // "co" is as often "company" as Colorado.
  if (words[state] === 'co' || place_ends.includes(words[0] ?? '')) return
  if (state > 0 && (state < 2 || read[state - 2])) read[state - 1] = true
}
