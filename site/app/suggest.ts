import type { Catalog } from '../../src/schema/catalog.ts'

import { askedPurchase } from './typed-amount.ts'

// Every store and category name the search boxes know, A to Z.
export function searchNames(catalog: Catalog): string[] {
  return [
    ...new Set([
      ...catalog.categories.flatMap((c) => [c.name, ...c.aliases]),
      ...catalog.merchants.seed.map((m) => m.name),
      ...catalog.merchants.overrides.map((m) => m.name),
    ]),
  ].sort((a, b) => a.localeCompare(b))
}

export const SUGGESTED = 6

// The names worth a tap for what's typed so far: those that start with it,
// then those with a later word that does. Names differing only in case count
// once, and the typed name itself isn't suggested back.
export function suggestionsFor(
  text: string,
  names: readonly string[],
  limit = SUGGESTED,
): string[] {
  const typed = text.trim().toLowerCase()
  if (typed === '') return []
  const seen = new Set([typed])
  const starts: string[] = []
  const words: string[] = []
  for (const name of names) {
    const lower = name.toLowerCase()
    if (seen.has(lower)) continue
    if (lower.startsWith(typed)) {
      seen.add(lower)
      starts.push(name)
    } else if (wordStarts(lower, typed)) {
      seen.add(lower)
      words.push(name)
    }
    if (starts.length >= limit) break
  }
  return [...starts, ...words].slice(0, limit)
}

function wordStarts(name: string, typed: string): boolean {
  let at = name.indexOf(typed, 1)
  while (at > 0) {
    if (!/[a-z0-9]/.test(name.charAt(at - 1))) return true
    at = name.indexOf(typed, at + 1)
  }
  return false
}

export function storeSearchPills(
  catalog: Catalog,
  text: string,
  query: string,
  names: readonly string[],
  known: ReadonlySet<string>,
): string[] | null {
  const typed = text.trim().toLowerCase()
  if (!typed) return null
  const matches = text === query ? [] : suggestionsFor(text, names)
  if (matches.length > 0) return matches
  return known.has(askedPurchase(catalog, text).merchant.toLowerCase())
    ? null
    : []
}
