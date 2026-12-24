import type { Merchant } from '../schema/merchant.ts'
import type { ExtraWords, OtherBusiness } from '../schema/perks.ts'
import { STATE_CODE, STATE_NAME } from './states.ts'

// How well the words after a store's name fit it.
export type Fit = 'store' | 'unsure' | 'other'

type Kind = OtherBusiness['kinds'][number]
type Lists = { other: OtherBusiness; extra: ExtraWords }
type Words = {
  kinds: Map<string, Kind>
  plain: Set<string>
  departments: Set<string>
  goods: Set<string>
  cities: Set<string>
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
  const { plain, departments, goods, cities, stops } = extra
  const words = {
    kinds,
    plain: new Set(plain),
    departments: new Set(departments),
    goods: new Set(goods),
    cities: new Set(cities),
    stops: new Set(stops),
    starts: new Set(extra.place_starts),
    ends: new Set(extra.place_ends),
    longest: Math.max(
      ...[
        ...kinds.keys(),
        ...plain,
        ...departments,
        ...goods,
        ...cities,
        ...stops,
      ].map((w) => w.split(' ').length),
    ),
  }
  indexes.set(other, words)
  return words
}

const within = (category: string, among: readonly string[]) =>
  among.some((c) => category === c || category.startsWith(`${c}.`))

// What follows a store number is where the store is. Three digits are as often
// part of a name ("Delta 360 Plumbing").
const STORE_NUMBER = /\d{4}/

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
  const { other, extra } = lists
  if (other.sellers.includes(store.id)) return 'store'
  const said = rest.split(' ').map((w) => w.replace(/\.+$/, ''))
  const end = said.findIndex(
    (w, i) =>
      STORE_NUMBER.test(w) ||
      index.stops.has(w) ||
      index.stops.has(said.slice(i, i + 2).join(' ')),
  )
  const words = end === -1 ? said : said.slice(0, end)
  const phrases = (at: number) =>
    Array.from({ length: Math.min(index.longest, words.length - at) }, (_, n) =>
      words.slice(at, at + n + 1).join(' '),
    ).reverse()
  const named = [store]
  const sellsGoods = () =>
    named.some((m) => within(m.category, extra.goods_stores))
  const keeps = () =>
    sellsGoods() || named.some((m) => within(m.category, other.also_kept))
  // A store of any kind of travel has each kind of it.
  const has = (m: Merchant, { words: own, stores = [], counter }: Kind) =>
    (counter && within(m.category, other.counters)) ||
    [m.category, ...(m.ambiguity?.may_code_as ?? [])].some(
      (c) => within(c, stores) || stores.some((s) => within(s, [c])),
    ) ||
    own.some((w) => namesOf(m).some((n) => ` ${n} `.includes(` ${w} `)))
  // Things bought, right after a kind of business or one word on: "coffee
  // maker", "college dorm stuff".
  const goodsAt = (at: number) =>
    [at, at + 1].some((from) => phrases(from).some((p) => index.goods.has(p)))
  const free = (text: string) =>
    index.plain.has(text) ||
    index.cities.has(text) ||
    (index.departments.has(text) && sellsGoods()) ||
    named.some(
      (m) => (!text.includes(' ') && ownWords(m).has(text)) || sells(m, text),
    )
  const endsInState = (at: number) =>
    at === words.length - 1 && STATE_CODE.test(words[at] ?? '')
  const isStreet = (at: number) =>
    other.streets.includes(words[at] ?? '') && !endsInState(at)

  let fit: Fit = 'store'
  const read = words.map(
    (w, i) =>
      w.length < 3 ||
      /[\d.]/.test(w) ||
      (w.length === 3 && /\d/.test(said[i + 1] ?? '')),
  )
  for (let at = 0; at < words.length;) {
    const from = at
    const text = phrases(at).find(
      (p) =>
        index.kinds.has(p) ||
        (index.goods.has(p) && sellsGoods()) ||
        free(p) ||
        storeNamed(p),
    )
    at += text?.split(' ').length ?? 1
    if (text === undefined) continue
    const kind = index.kinds.get(text)
    const goods = !kind && index.goods.has(text) && sellsGoods()
    read.fill(true, goods ? 0 : from, at)
    if (!kind) {
      const another = goods || free(text) ? undefined : storeNamed(text)
      if (another) named.push(another)
      continue
    }
    if (isStreet(at) || named.some((m) => has(m, kind))) continue
    if (sellsGoods() && goodsAt(at)) continue
    const town =
      other.towns.includes(text) && (endsInState(at) || endsInState(at + 1))
    if (!keeps() && !kind.unsure && !goodsAt(at) && !town) return 'other'
    fit = 'unsure'
  }
  if (fit === 'unsure') return fit
  if (
    words.some((_, i) =>
      index.cities.has([key, ...words.slice(0, i + 1)].join(' ')),
    )
  )
    return 'unsure'
  if (within(store.category, extra.located)) return 'store'
  readPlaces(words, read, index, isStreet)
  return read.every(Boolean) ? 'store' : 'unsure'
}

// Marks the words that say where a store is: "old church rd", "pike place",
// "smo 10234", and before a state, "glenview il".
function readPlaces(
  words: string[],
  read: boolean[],
  { starts, ends }: Words,
  isStreet: (at: number) => boolean,
) {
  words.forEach((word, i) => {
    if (isStreet(i)) read.fill(true, Math.max(i - 2, 0), i + 1)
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
