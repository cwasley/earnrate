// How a list of cards is narrowed as someone types, the same on the site's
// list pages (/cards/, /bonus-rules) and in the iPhone app's Cards tab: a
// card stays when every typed word is somewhere in its names or its
// issuer's, and, once an issuer's name is typed in full, it's one that name
// names (`cardMatchesTyped`). Its other names count only when no card's own
// names match, so they never add to a search that already works, except that
// typing exactly the name shown beside a card (`familiarName`) always finds
// it, after the cards found by their own, and typing exactly its short form
// ("BA") finds it first. Node-free.
import {
  otherNames,
  otherNameTyped,
  ownNameTyped,
  shortFormTyped,
  shownNameTyped,
  withoutFiller,
} from './other-names.ts'
import { NETWORK_NAMES } from './text.ts'
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'

export {
  exactNames,
  familiarName,
  plainName,
  plainNameWords,
} from './other-names.ts'

// The names people search for a card by: its full name and the short name
// earnrate uses (a store card's is its full name), plus the issuer's own
// abbreviation ("NFCU cashRewards") when it's neither.
export function cardNames(card: Card, shortName: (id: string) => string) {
  const name = card.only_at ? card.name : shortName(card.id)
  const spoken = [...new Set([card.name, name])]
  const abbreviated =
    card.short_name !== undefined && !spoken.includes(card.short_name)
      ? [card.short_name]
      : []
  return { name, spoken, abbreviated }
}

export function networkNames(card: Card): string[] {
  return card.network === 'store'
    ? []
    : [card.network, NETWORK_NAMES[card.network] ?? card.network]
}

// A card's words, lowercased and once each: its names and its issuer's
// ("amex", "bofa").
export function cardSearchWords(
  catalog: Catalog,
  card: Card,
  shortName: (id: string) => string,
): string[] {
  const { spoken, abbreviated } = cardNames(card, shortName)
  const issuer = catalog.issuers.find((i) => i.id === card.issuer)
  return searchWords([
    ...spoken,
    ...abbreviated,
    ...networkNames(card),
    issuer?.name ?? card.issuer,
    ...(issuer?.search ?? []),
  ])
}

export const searchWords = (words: string[]) => [
  ...new Set(words.map((w) => w.toLowerCase())),
]

// Every word typed, found anywhere in the row's words joined by spaces;
// nothing typed matches everything.
export function matchesTyped(words: string[], typed: string): boolean {
  return matchesText(words.join(' '), typed)
}

function matchesText(text: string, typed: string): boolean {
  return typed
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w !== '')
    .every((w) => text.includes(w))
}

// Text as whole words between spaces, so a phrase matches only whole words:
// "U.S. Bank" and "us bank" are both " us bank ".
export const phraseText = (text: string) =>
  ` ${text
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `

export type IssuerPhrase = { issuer: string; phrase: string }

const phrases = new WeakMap<Catalog, IssuerPhrase[]>()

function issuerPhrases(catalog: Catalog) {
  let cached = phrases.get(catalog)
  if (!cached) {
    cached = catalog.issuers.flatMap((issuer) =>
      [issuer.name, ...issuer.search]
        .map(phraseText)
        .filter((p) => p.trim() !== '')
        .map((phrase) => ({ issuer: issuer.id, phrase })),
    )
    phrases.set(catalog, cached)
  }
  return cached
}

export function typedIssuerPhrases(catalog: Catalog, typed: string) {
  const text = phraseText(typed)
  return issuerPhrases(catalog).filter((p) => text.includes(p.phrase))
}

export function issuerMatcher(card: Card, names: string[]) {
  const searchable = [...names, ...networkNames(card)].map(phraseText)
  return (asked: IssuerPhrase[]): 'issuer' | 'name' | null => {
    if (!asked.length || asked.some((a) => a.issuer === card.issuer))
      return 'issuer'
    return asked.some((a) => searchable.some((n) => n.includes(a.phrase)))
      ? 'name'
      : null
  }
}

export function cardIssuerPhrases(
  catalog: Catalog,
  card: Card,
  shortName: (id: string) => string,
): string[] {
  const { spoken, abbreviated } = cardNames(card, shortName)
  const match = issuerMatcher(card, [card.id, ...spoken, ...abbreviated])
  return [
    ...new Set(
      issuerPhrases(catalog)
        .filter((p) => match([p]) !== null)
        .map((p) => p.phrase.trim()),
    ),
  ]
}

type SearchRow = {
  shortName: (id: string) => string
  text: string
  own: string[]
}

const rows = new WeakMap<Catalog, WeakMap<Card, SearchRow>>()

function rowFor(
  catalog: Catalog,
  card: Card,
  shortName: (id: string) => string,
): SearchRow {
  let index = rows.get(catalog)
  if (!index) {
    index = new WeakMap()
    rows.set(catalog, index)
  }
  let row = index.get(card)
  if (row?.shortName !== shortName) {
    row = {
      shortName,
      text: cardSearchWords(catalog, card, shortName).join(' '),
      own: cardIssuerPhrases(catalog, card, shortName),
    }
    index.set(card, row)
  }
  return row
}

// `matchesTyped` for a card, and only cards an issuer phrase typed names.
function ownNamesMatch(
  catalog: Catalog,
  card: Card,
  shortName: (id: string) => string,
  typed: string,
): boolean {
  const { text, own } = rowFor(catalog, card, shortName)
  if (!matchesText(text, typed)) return false
  const asked = typedIssuerPhrases(catalog, typed)
  return asked.length === 0 || asked.some((a) => own.includes(a.phrase.trim()))
}

// For a card whose own and other names cover what was typed (`covered`): an
// issuer typed is the card's or in one of those names ("Barclays AAdvantage
// Aviator Red", now Citi's).
export function otherNamesMatch(
  catalog: Catalog,
  card: Card,
  typed: string,
  covered: boolean,
): boolean {
  if (!covered) return false
  const by = issuerMatcher(card, [
    card.id,
    card.name,
    ...otherNames(catalog, card).map((n) => n.name),
  ])
  return by(typedIssuerPhrases(catalog, typed)) !== null
}

type Step = 'own' | 'no-filler' | 'other'
const steps = new WeakMap<
  Catalog,
  { typed: string; shortName: (id: string) => string; step: Step }
>()

// The first way of reading what was typed that finds any card at all.
function stepFor(
  catalog: Catalog,
  shortName: (id: string) => string,
  typed: string,
): Step {
  const last = steps.get(catalog)
  if (last?.typed === typed && last.shortName === shortName) return last.step
  const finds = (text: string) =>
    catalog.cards.some((c) => ownNamesMatch(catalog, c, shortName, text))
  const step = finds(typed)
    ? 'own'
    : finds(withoutFiller(typed))
      ? 'no-filler'
      : 'other'
  steps.set(catalog, { typed, shortName, step })
  return step
}

export function cardMatchesTyped(
  catalog: Catalog,
  card: Card,
  shortName: (id: string) => string,
  typed: string,
): boolean {
  const step = stepFor(catalog, shortName, typed)
  return step === 'other'
    ? otherNamesMatch(
        catalog,
        card,
        typed,
        ownNameTyped(catalog, card, typed) ||
          otherNameTyped(catalog, card, typed)?.all === true,
      )
    : foundByOwn(catalog, card, shortName, typed, step) ||
        shownNameTyped(catalog, card, typed) ||
        shortFormTyped(catalog, card, typed)
}

const foundByOwn = (
  catalog: Catalog,
  card: Card,
  shortName: (id: string) => string,
  typed: string,
  step: Exclude<Step, 'other'>,
) =>
  ownNamesMatch(
    catalog,
    card,
    shortName,
    step === 'own' ? typed : withoutFiller(typed),
  )

// How closely one of a card's names fits what was typed, for putting the
// closest first in a narrowed list: the fewest words a name has that no
// typed word starts. "amex gold": Amex Gold 0, Amex Business Gold 1.
export function typedCloseness(names: string[], typed: string): number {
  const words = (text: string) =>
    text
      .toLowerCase()
      .split(/[^a-z0-9+]+/)
      .filter((w) => w !== '')
  const asked = words(typed)
  return Math.min(
    ...names.map(
      (name) =>
        words(name).filter((w) => !asked.some((a) => w.startsWith(a))).length,
    ),
  )
}

// More than any name's words, so these sort after every closer card.
const SHOWN_NAME_ONLY = 100

// `typedCloseness` for a card, by its other names too when they're what the
// search matched on. A card found only by the name shown beside its own goes
// after the rest.
export function cardCloseness(
  catalog: Catalog,
  card: Card,
  shortName: (id: string) => string,
  typed: string,
): number {
  if (shortFormTyped(catalog, card, typed)) return 0
  const { spoken, abbreviated } = cardNames(card, shortName)
  const own = [...spoken, ...abbreviated, shortName(card.id)]
  const step = stepFor(catalog, shortName, typed)
  if (step === 'other')
    return typedCloseness(
      [...own, ...otherNames(catalog, card).map((n) => n.name)],
      typed,
    )
  const last =
    shownNameTyped(catalog, card, typed) &&
    !foundByOwn(catalog, card, shortName, typed, step)
  return typedCloseness(own, typed) + (last ? SHOWN_NAME_ONLY : 0)
}

// The list of every card: earnrate.dev's /cards/ and the app's Cards tab.
export const CARDS_INDEX = {
  title: 'Credit cards earnrate tracks',
  filterLabel: 'Find a card',
  placeholder: 'Sapphire, Amex Gold, Southwest…',
  none: 'No cards match.',
  art: "The card pictures are earnrate's drawings in each card's color, not the banks' designs.",
}

export const cardsIndexLead = (count: number) =>
  `Every earning rule for ${String(count)} U.S. cards, quoted from the bank's own terms`

// A card's name in the list: the issuer's own short name when it has one.
export const cardIndexName = (
  card: Card,
  shortName: (id: string) => string,
): string => card.short_name ?? shortName(card.id)
