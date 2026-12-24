import type { Merchant } from '../schema/merchant.ts'
import type { ExtraWords, OtherBusiness } from '../schema/perks.ts'

// How well the words after a store's name fit it.
export type Fit = 'store' | 'unsure' | 'other'

type Kind = OtherBusiness['kinds'][number]
type Lists = { other: OtherBusiness; extra: ExtraWords | undefined }
type Words = {
  kinds: Map<string, Kind>
  places: Set<string>
  streets: Set<string>
  sellers: Set<string>
  goods: Set<string>
  longest: number
}

const indexes = new WeakMap<OtherBusiness, Words>()

function wordsOf({ other: data, extra }: Lists): Words {
  const known = indexes.get(data)
  if (known) return known
  const kinds = new Map(
    data.kinds.flatMap((k) => k.words.map((w) => [w, k] as const)),
  )
  const words = {
    kinds,
    places: new Set(data.places),
    streets: new Set(data.streets),
    sellers: new Set(data.sellers),
    goods: new Set(extra?.goods),
    longest: Math.max(
      ...[...kinds.keys(), ...data.places, ...(extra?.goods ?? [])].map(
        (w) => w.split(' ').length,
      ),
    ),
  }
  indexes.set(data, words)
  return words
}

const within = (category: string, among: readonly string[]) =>
  among.some((c) => category === c || category.startsWith(`${c}.`))

// What follows a store number is where the store is.
const STORE_NUMBER = /\d{3}/

// Whether `rest`, the words after a store's name, still name that store.
// `storeNamed` finds a store by its whole name, and `namesOf` lists a
// store's names, all normalized. Words after another store's name can be
// that store's: "uber eats cvs pharmacy".
export function longerName(
  lists: Lists,
  store: Merchant,
  rest: string,
  storeNamed: (words: string) => Merchant | undefined,
  namesOf: (store: Merchant) => string[],
): Fit {
  const { kinds, places, streets, sellers, goods, longest } = wordsOf(lists)
  if (sellers.has(store.id)) return 'store'
  const said = rest.split(' ').map((w) => w.replace(/\.+$/, ''))
  const number = said.findIndex((w) => STORE_NUMBER.test(w))
  const words = number === -1 ? said : said.slice(0, number)
  const has = (at: Merchant, { words: own, stores = [], also = [] }: Kind) =>
    also.includes(at.id) ||
    [at.category, ...(at.ambiguity?.may_code_as ?? [])].some((c) =>
      within(c, stores),
    ) ||
    own.some((w) => namesOf(at).some((n) => ` ${n} `.includes(` ${w} `)))
  const named = [store]
  const sellsGoods = () =>
    named.some((m) => within(m.category, lists.extra?.goods_stores ?? []))
  // Things bought, right after a kind of business or one word on: "coffee
  // maker", "college dorm stuff".
  const goodsAt = (at: number) =>
    [at, at + 1].some((from) =>
      Array.from({ length: longest }, (_, n) =>
        words.slice(from, from + n + 1).join(' '),
      ).some((p) => goods.has(p)),
    )
  let fit: Fit = 'store'
  for (let at = 0; at < words.length;) {
    let length = Math.min(longest, words.length - at)
    let kind: Kind | undefined
    for (; length > 0; length--) {
      const phrase = words.slice(at, at + length).join(' ')
      kind = kinds.get(phrase)
      if (kind || places.has(phrase) || goods.has(phrase)) break
      const another = storeNamed(phrase)
      if (another) {
        named.push(another)
        break
      }
    }
    at += Math.max(length, 1)
    const read = kind
    if (
      !read ||
      streets.has(words[at] ?? '') ||
      named.some((m) => has(m, read))
    )
      continue
    const bought = goodsAt(at)
    if (bought && sellsGoods()) continue
    if (read.unsure !== true && !bought) return 'other'
    fit = 'unsure'
  }
  return fit
}
