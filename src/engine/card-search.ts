// How a list of cards is narrowed as someone types, the same on the site's
// list pages (/cards/, /bonus-rules) and in the iPhone app's Cards tab: a
// card stays when every typed word is somewhere in its names or its
// issuer's, and, once an issuer's name is typed in full, it's one that name
// names (`cardMatchesTyped`). Node-free.
import { NETWORK_NAMES } from './text.ts'
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'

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
  const text = words.join(' ')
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

// The issuers' names and search phrases ("credit one", "us bank") typed in
// full. Once one is, the cards it names are only that issuer's and those
// with the phrase in their own name ("Credit One Wander American Express"
// for "amex"): word by word, "credit one" is in every "Credit Card" from
// Capital One.
export function typedIssuerPhrases(catalog: Catalog, typed: string) {
  const text = phraseText(typed)
  return catalog.issuers.flatMap((issuer) =>
    [issuer.name, ...issuer.search]
      .map(phraseText)
      .filter((p) => p.trim() !== '' && text.includes(p))
      .map((phrase) => ({ issuer: issuer.id, phrase })),
  )
}

export type IssuerPhrase = ReturnType<typeof typedIssuerPhrases>[number]

// Whether a card is one an issuer phrase typed names: 'issuer' for that
// issuer's cards, 'name' for a card with the phrase in its own names, null
// for neither. With no phrase typed, every card is 'issuer'.
export function namedByIssuerPhrase(
  card: Card,
  names: string[],
  asked: IssuerPhrase[],
): 'issuer' | 'name' | null {
  if (asked.length === 0) return 'issuer'
  if (asked.some((a) => a.issuer === card.issuer)) return 'issuer'
  const searchable = [...names, ...networkNames(card)]
  return asked.some((a) =>
    searchable.some((n) => phraseText(n).includes(a.phrase)),
  )
    ? 'name'
    : null
}

// Every issuer phrase that names a card (`namedByIssuerPhrase`), as whole
// words: the site's list pages narrow by these in the browser.
export function cardIssuerPhrases(
  catalog: Catalog,
  card: Card,
  shortName: (id: string) => string,
): string[] {
  const { spoken, abbreviated } = cardNames(card, shortName)
  const names = [card.id, ...spoken, ...abbreviated]
  return [
    ...new Set(
      catalog.issuers.flatMap((issuer) =>
        [issuer.name, ...issuer.search]
          .map(phraseText)
          .filter(
            (p) =>
              p.trim() !== '' &&
              namedByIssuerPhrase(card, names, [
                { issuer: issuer.id, phrase: p },
              ]) !== null,
          )
          .map((p) => p.trim()),
      ),
    ),
  ]
}

// `matchesTyped` for a card, and only cards an issuer phrase typed names.
export function cardMatchesTyped(
  catalog: Catalog,
  card: Card,
  shortName: (id: string) => string,
  typed: string,
): boolean {
  if (!matchesTyped(cardSearchWords(catalog, card, shortName), typed))
    return false
  const asked = typedIssuerPhrases(catalog, typed)
  if (asked.length === 0) return true
  const own = cardIssuerPhrases(catalog, card, shortName)
  return asked.some((a) => own.includes(a.phrase.trim()))
}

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
