// What people call a card besides its own name: names it had before, the
// airline, hotel or store it belongs to, its points program and common
// short forms. They only find cards in a search. They never name a store, so
// nothing that answers a purchase may read them. Node-free.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { currencyName, NETWORK_NAMES } from './text.ts'

export type OtherName = {
  name: string
  // Why a search by it finds the card: "formerly Alaska Airlines Visa".
  says: string
  former: boolean
}

// Every card is one of these, so they never decide a match.
const FILLER = new Set(['card', 'cards', 'credit', 'the'])
// Words so many cards share that matching only on them says nothing.
const COMMON = new Set([
  ...FILLER,
  'visa',
  'mastercard',
  'world',
  'elite',
  'signature',
  'infinite',
  'airline',
  'airlines',
  'rewards',
])
export const tellingWord = (word: string) => !COMMON.has(word)

const wordsBetween = (text: string, between: RegExp): string[] =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\p{M}.'’®™]/gu, '')
    .replace(/\+/g, ' plus ')
    .replace(/&/g, ' and ')
    .split(between)
    .filter((w) => w !== '')

const nameWords = (text: string) => wordsBetween(text, /[^a-z0-9]+/)
// A name as words with marks and capitals dropped: "tj maxx".
export const plainName = (text: string) => nameWords(text).join(' ')
const hyphened = (text: string) => wordsBetween(text, /[^a-z0-9-]+/)

// What was typed, less filler. Hyphens stay, so an id isn't read as words.
const typedWords = (typed: string): string[] =>
  hyphened(typed).filter((w) => !FILLER.has(w))

// "Delta Air Lines" is typed "delta airlines" too.
const withPairs = (words: string[]): string[] => [
  ...words,
  ...words.slice(1).map((w, i) => `${words[i] ?? ''}${w}`),
]

// The words typed less the filler, or as typed when that's all there is.
export function withoutFiller(typed: string): string {
  const words = typed.trim().split(/\s+/)
  const kept = words.filter((w) => !FILLER.has(w.toLowerCase()))
  return (kept.length === 0 ? words : kept).join(' ')
}

type Partners = {
  byCard: Map<string, string[]>
  byCurrency: Map<string, string[]>
}

const partners = new WeakMap<Catalog, Partners>()

// The stores each card belongs to. A co-brand's points name its brand for
// the cards data/perks.yaml's `brands` leaves out, those with no fee.
function partnersOf(catalog: Catalog, card: Card): string[] {
  let found = partners.get(catalog)
  if (!found) {
    const { brands = [], brand_only = [] } = catalog.perks ?? {}
    found = { byCard: new Map(), byCurrency: new Map() }
    for (const b of brand_only) found.byCurrency.set(b.currency, b.at)
    for (const b of brands)
      for (const id of b.cards) {
        found.byCard.set(id, [b.merchant])
        const currency = catalog.cards.find((c) => c.id === id)?.currency
        if (currency !== undefined && currency !== 'cash')
          found.byCurrency.set(currency, [b.merchant])
      }
    partners.set(catalog, found)
  }
  const named = catalog.perks?.card_names?.cards.find((c) => c.id === card.id)
  return [
    ...new Set([
      ...(found.byCard.get(card.id) ?? []),
      ...(card.only_at ?? []),
      ...(found.byCurrency.get(card.currency) ?? []),
      ...(named?.of ?? []),
    ]),
  ]
}

const names = new WeakMap<Catalog, Map<string, OtherName[]>>()

// None without data/perks.yaml's `card_names`, as in an iPhone app's bundle
// from before it existed.
export function otherNames(catalog: Catalog, card: Card): OtherName[] {
  const list = catalog.perks?.card_names
  if (!list) return []
  let byCard = names.get(catalog)
  if (!byCard) {
    byCard = new Map()
    names.set(catalog, byCard)
  }
  const cached = byCard.get(card.id)
  if (cached) return cached
  const entry = list.cards.find((c) => c.id === card.id)
  const merchants = [...catalog.merchants.overrides, ...catalog.merchants.seed]
  const points =
    card.currency === 'cash' ? null : currencyName(catalog, card.currency)
  const program = list.programs.find((p) => p.currency === card.currency)
  const built: OtherName[] = [
    ...(entry?.former ?? []).map(({ name }) => ({
      name,
      says: `formerly ${name}`,
      former: true,
    })),
    ...partnersOf(catalog, card).flatMap((id) => {
      const name = merchants.find((m) => m.id === id)?.name
      return name === undefined
        ? []
        : [{ name, says: `for ${name}`, former: false }]
    }),
    ...(entry?.also ?? []).map((name) => ({
      name,
      says: `also called ${name}`,
      former: false,
    })),
    ...(points === null
      ? []
      : [{ name: points, says: `earns ${points}`, former: false }]),
    ...(points === null
      ? []
      : (program?.former ?? []).map(({ name }) => ({
          name,
          says: `earns ${points}, formerly ${name}`,
          former: false,
        }))),
  ]
  byCard.set(card.id, built)
  return built
}

// The one name to show beside a card's own in a list ("Atmos Rewards Ascent",
// then "Alaska Airlines"), or null when its own already says what people
// call it.
export function familiarName(catalog: Catalog, cardId: string): string | null {
  return (
    catalog.perks?.card_names?.cards.find((c) => c.id === cardId)?.shown ?? null
  )
}

// "Synchrony Bank" has to go before "Synchrony", or "bank" is left.
const longestFirst = (phrases: string[]) =>
  phrases.sort((a, b) => b.length - a.length)

type Brand = { name: string; own: boolean; issuer: string[] }
const brands = new WeakMap<Catalog, Map<string, Brand | null>>()

// The airline, hotel or store name shown beside a card, or one shown beside
// other cards that this card's own name has in full (AAdvantage MileUp's says
// "American Airlines").
export function brandOf(catalog: Catalog, card: Card): Brand | null {
  let byCard = brands.get(catalog)
  if (!byCard) {
    const shown = new Map(
      catalog.cards.flatMap((c) => {
        const name = familiarName(catalog, c.id)
        return name === null ? [] : [[c.id, plainName(name)]]
      }),
    )
    byCard = new Map(
      catalog.cards.map((c) => {
        const own = ` ${plainName(c.name)} `
        const inOwn = [...shown.values()].find((n) => own.includes(` ${n} `))
        const name = inOwn ?? shown.get(c.id)
        const by = catalog.issuers.find((i) => i.id === c.issuer)
        const issuer = [by?.name ?? '', ...(by?.search ?? [])].map(plainName)
        return [
          c.id,
          name === undefined
            ? null
            : {
                name,
                own: inOwn !== undefined,
                issuer: longestFirst([...new Set(issuer)]),
              },
        ]
      }),
    )
    brands.set(catalog, byCard)
  }
  return byCard.get(card.id) ?? null
}

// Fewer letters than this start too many cards' own names.
export const BRAND_LETTERS = 4

// How closely a card's brand name fits what was typed, less the filler and the
// card's own issuer ("citi american"), when that's the name or the start of it
// ("amer", "american air"): the words still to type, a card with it in its own
// name just ahead of one it's only shown beside. Null when it isn't.
export function brandCloseness(
  catalog: Catalog,
  card: Card,
  typed: string,
): number | null {
  const brand = brandOf(catalog, card)
  if (brand === null) return null
  const words = brand.issuer
    .reduce((t, by) => t.replace(` ${by} `, ' '), ` ${plainName(typed)} `)
    .split(' ')
    .filter((w) => w !== '' && !FILLER.has(w))
  if (words.join('').length < BRAND_LETTERS) return null
  if (!brand.name.startsWith(words.join(' '))) return null
  return brand.name.split(' ').length - words.length + (brand.own ? 0.25 : 0.5)
}

export const brandTyped = (catalog: Catalog, card: Card, typed: string) =>
  brandCloseness(catalog, card, typed) !== null

// Whether what was typed is exactly one of the card's short forms, with or
// without its network or filler ("ba", "ba visa", "ba card"). Two or three
// letters start many cards' own names, so this alone puts the card first.
export function shortFormTyped(
  catalog: Catalog,
  card: Card,
  typed: string,
): boolean {
  return shortForms(catalog, card).includes(plainName(typed))
}

function shortForms(catalog: Catalog, card: Card): string[] {
  const also =
    catalog.perks?.card_names?.cards.find((c) => c.id === card.id)?.also ?? []
  const network = plainName(NETWORK_NAMES[card.network] ?? card.network)
  return also
    .map(plainName)
    .flatMap((n) => [n, `${n} ${network}`])
    .flatMap((n) => [n, `${n} card`, `${n} credit card`])
}

// What finds a card when it's exactly what was typed, for a page's own script.
export const exactNames = (catalog: Catalog, card: Card): string[] => [
  ...new Set(shortForms(catalog, card)),
]

// Why a card found by its brand or a short form was.
export function brandSays(catalog: Catalog, card: Card, typed: string) {
  const says = (name: string | undefined) =>
    otherNames(catalog, card).find((n) => plainName(n.name) === name)?.says
  const brand = brandTyped(catalog, card, typed)
    ? brandOf(catalog, card)?.name
    : undefined
  return (
    says(plainName(typed)) ??
    says(brand) ??
    otherNameTyped(catalog, card, typed)?.name.says
  )
}

type Row = { own: string[]; others: { is: OtherName; words: string[] }[] }
const rows = new WeakMap<Catalog, Map<string, Row>>()

function rowOf(catalog: Catalog, card: Card): Row {
  let byCard = rows.get(catalog)
  if (!byCard) {
    byCard = new Map()
    rows.set(catalog, byCard)
  }
  const cached = byCard.get(card.id)
  if (cached) return cached
  const issuer = catalog.issuers.find((i) => i.id === card.issuer)
  const row: Row = {
    own: [
      card.id,
      card.name,
      card.short_name ?? '',
      card.issuer,
      ...(issuer?.search ?? []),
      card.network,
      NETWORK_NAMES[card.network] ?? '',
    ]
      .flatMap(nameWords)
      .concat(hyphened(card.name)),
    others: otherNames(catalog, card).map((is) => ({
      is,
      words: withPairs(nameWords(is.name)),
    })),
  }
  byCard.set(card.id, row)
  return row
}

const otherWords = (row: Row) => row.others.flatMap((o) => o.words)

const allWords = new WeakMap<Catalog, Set<string>>()

// Whether a word is in any card's other names, whole.
export function isOtherNameWord(catalog: Catalog, word: string): boolean {
  let words = allWords.get(catalog)
  if (!words) {
    words = new Set(catalog.cards.flatMap((c) => otherWords(rowOf(catalog, c))))
    allWords.set(catalog, words)
  }
  return words.has(word)
}

// The words of a card's own names as people type them ("kohls") and of its
// other names, for a page's own script to look in.
export function plainNameWords(catalog: Catalog, card: Card): string[] {
  const row = rowOf(catalog, card)
  return [...new Set([...otherWords(row), ...row.own])]
}

// Whether a card's own names cover what was typed once marks are dropped
// ("sams club").
export function ownNameTyped(
  catalog: Catalog,
  card: Card,
  typed: string,
): boolean {
  const { own } = rowOf(catalog, card)
  const asked = typedWords(typed)
  return asked.length > 0 && asked.every((t) => own.some((w) => starts(w, t)))
}

export type Alike = (word: string, typed: string) => boolean
const starts: Alike = (word, typed) => word.startsWith(typed)

// The other name that covers the most of what was typed beyond the card's
// own names, whether the two together cover every word, and which words
// matched.
export function otherNameTyped(
  catalog: Catalog,
  card: Card,
  typed: string,
  alike: Alike = starts,
): { name: OtherName; all: boolean; words: string[] } | null {
  const { own, others } = rowOf(catalog, card)
  const asked = typedWords(typed)
  const beyond = asked.filter((t) => !own.some((w) => starts(w, t)))
  let best: { name: OtherName; count: number } | null = null
  const covered = new Set<string>()
  for (const { is, words } of others) {
    const hits = beyond.filter((t) => words.some((w) => alike(w, t)))
    for (const t of hits) covered.add(t)
    if (hits.length > (best?.count ?? 0))
      best = { name: is, count: hits.length }
  }
  return best === null
    ? null
    : {
        name: best.name,
        all: beyond.every((t) => covered.has(t)),
        words: asked.filter((t) => !beyond.includes(t) || covered.has(t)),
      }
}
