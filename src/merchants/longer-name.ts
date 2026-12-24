import type { Merchant } from '../schema/merchant.ts'
import type { ExtraWords, OtherBusiness } from '../schema/perks.ts'
import { STATE_CODE, STATE_NAME } from './states.ts'

// How well the words after a store's name fit it.
export type Fit = 'store' | 'unsure' | 'other'

type Kind = OtherBusiness['kinds'][number]
type Lists = { other: OtherBusiness; extra: ExtraWords | undefined }
type Words = {
  kinds: Map<string, Kind>
  places: Set<string>
  streets: Set<string>
  sellers: Set<string>
  plain: Set<string>
  departments: Set<string>
  goods: Set<string>
  stops: Set<string>
  starts: Set<string>
  ends: Set<string>
  longest: number
}

// What the catalog says about a store and a phrase, all normalized.
export type Known = {
  storeNamed: (words: string) => Merchant | undefined
  namesOf: (store: Merchant) => string[]
  // Words of the store's other names, and of its cards, points and programs.
  ownWords: (store: Merchant) => ReadonlySet<string>
  // Whether the phrase is a kind of purchase the store is for or sells.
  sells: (store: Merchant, words: string) => boolean
}

const indexes = new WeakMap<OtherBusiness, Words>()

function wordsOf({ other, extra }: Lists): Words {
  const known = indexes.get(other)
  if (known) return known
  const kinds = new Map(
    other.kinds.flatMap((k) => k.words.map((w) => [w, k] as const)),
  )
  const words = {
    kinds,
    places: new Set([...other.places, ...(extra?.cities ?? [])]),
    streets: new Set(other.streets),
    sellers: new Set(other.sellers),
    plain: new Set(extra?.plain),
    departments: new Set(extra?.departments),
    goods: new Set(extra?.goods),
    stops: new Set(extra?.stops),
    starts: new Set(extra?.place_starts),
    ends: new Set(extra?.place_ends),
    longest: 0,
  }
  words.longest = Math.max(
    ...[
      ...kinds.keys(),
      ...words.places,
      ...words.plain,
      ...words.departments,
      ...words.goods,
      ...words.stops,
    ].map((w) => w.split(' ').length),
  )
  indexes.set(other, words)
  return words
}

const within = (category: string, among: readonly string[]) =>
  among.some((c) => category === c || category.startsWith(`${c}.`))

// What follows a store number is where the store is.
const STORE_NUMBER = /\d{3}/

// Whether `rest`, the words after a store's name, still name that store.
// Words after another store's name can be that store's: "uber eats cvs
// pharmacy". `key` is the name the store was found by.
export function longerName(
  lists: Lists,
  store: Merchant,
  key: string,
  rest: string,
  { storeNamed, namesOf, ownWords, sells }: Known,
): Fit {
  const index = wordsOf(lists)
  const { extra } = lists
  if (index.sellers.has(store.id)) return 'store'
  const said = rest.split(' ').map((w) => w.replace(/\.+$/, ''))
  const number = said.findIndex((w) => STORE_NUMBER.test(w))
  const before = number === -1 ? said : said.slice(0, number)
  const stop = before.findIndex(
    (w, i) =>
      index.stops.has(w) || index.stops.has(before.slice(i, i + 2).join(' ')),
  )
  const words = stop === -1 ? before : before.slice(0, stop)
  const phrase = (at: number, length: number) =>
    words.slice(at, at + length).join(' ')
  const has = (at: Merchant, { words: own, stores = [], also = [] }: Kind) =>
    also.includes(at.id) ||
    [at.category, ...(at.ambiguity?.may_code_as ?? [])].some((c) =>
      within(c, stores),
    ) ||
    own.some((w) => namesOf(at).some((n) => ` ${n} `.includes(` ${w} `)))
  const named = [store]
  const sellsGoods = () =>
    named.some((m) => within(m.category, extra?.goods_stores ?? []))
  // Things bought, right after a kind of business or one word on: "coffee
  // maker", "college dorm stuff".
  const goodsAt = (at: number) =>
    [at, at + 1].some((from) =>
      Array.from({ length: index.longest }, (_, n) => phrase(from, n + 1)).some(
        (p) => index.goods.has(p),
      ),
    )
  let fit: Fit = 'store'
  const read = words.map(
    (w, i) =>
      w.length < 3 ||
      /[\d.]/.test(w) ||
      (w.length === 3 && /\d/.test(said[i + 1] ?? '')),
  )
  const mark = (from: number, to: number) => {
    for (let i = Math.max(from, 0); i < to; i++) read[i] = true
  }
  for (let at = 0; at < words.length;) {
    let length = Math.min(index.longest, words.length - at)
    let kind: Kind | undefined
    for (; length > 0; length--) {
      const text = phrase(at, length)
      kind = index.kinds.get(text)
      if (kind) break
      if (index.goods.has(text) && sellsGoods()) {
        mark(0, at + length)
        break
      }
      if (
        index.places.has(text) ||
        index.plain.has(text) ||
        (index.departments.has(text) && sellsGoods()) ||
        named.some(
          (m) => (length === 1 && ownWords(m).has(text)) || sells(m, text),
        )
      ) {
        mark(at, at + length)
        break
      }
      const another = storeNamed(text)
      if (another) {
        named.push(another)
        mark(at, at + length)
        break
      }
    }
    const start = at
    at += Math.max(length, 1)
    if (!kind) continue
    mark(start, at)
    const own = kind
    if (index.streets.has(words[at] ?? '') || named.some((m) => has(m, own)))
      continue
    const goods = goodsAt(at)
    if (goods && sellsGoods()) continue
    if (own.unsure !== true && !goods) return 'other'
    fit = 'unsure'
  }
  if (!extra || fit === 'unsure') return fit
  if (
    extra.not_there.some((p) => ` ${key} ${rest} `.startsWith(` ${p} `)) &&
    !read.every(Boolean)
  )
    return 'unsure'
  if (within(store.category, extra.located)) return 'store'
  readPlaces(words, read, index)
  return read.every(Boolean) ? 'store' : 'unsure'
}

// Marks the words that say where a store is: "old church rd", "pike place",
// "smo 10234", and before a state, "glenview il".
function readPlaces(
  words: string[],
  read: boolean[],
  { streets, starts, ends }: Words,
) {
  words.forEach((word, i) => {
    if (streets.has(word)) read.fill(true, Math.max(i - 2, 0), i + 1)
    else if (ends.has(word) && i > 0) read.fill(true, i - 1, i + 1)
    else if (starts.has(word) && i + 1 < words.length) read.fill(true, i, i + 2)
    else if (STATE_NAME.test(words.slice(i, i + 2).join(' ')))
      read.fill(true, i, i + 2)
    else if (STATE_NAME.test(word)) read[i] = true
  })
  const state = words.findLastIndex((w) => STATE_CODE.test(w))
  if (state === -1 || !read.slice(state + 1).every(Boolean)) return
  read[state] = true
  // "co" is as often "company" as Colorado.
  if (words[state] === 'co' || ends.has(words[0] ?? '')) return
  if (state > 0 && (state < 2 || read[state - 2])) read[state - 1] = true
}
