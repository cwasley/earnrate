// Card-vs-card pages for earnrate.dev: which pairs get one, and each page's
// facts, from the engine's comparison (src/engine/card-vs-card.ts).
import {
  closestSibling,
  comparable,
  comparisonKit,
  compareSlug,
  MATCHUPS,
  type CardComparison,
} from '../src/engine/card-vs-card.ts'
import type { Card } from '../src/schema/card.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { RETIRED_COMPARISONS } from './compare-retired.ts'

export {
  comparable,
  compareSlug,
  MATCHUPS,
  type CompareCell,
  type CompareRow,
} from '../src/engine/card-vs-card.ts'

export type ComparePair = {
  slug: string // "<a>-vs-<b>", ids in alphabetical order
  a: string
  b: string
  siblings: boolean // one issuer's two cards that earn the same rewards
}

// Each card with its closest sibling, and the matchups. Cards closed to
// applicants and store cards aren't compared.
export function comparePairs(catalog: Catalog): ComparePair[] {
  const open = catalog.cards
    .filter(comparable)
    .sort((x, y) => x.id.localeCompare(y.id))
  const pairs = new Map<string, ComparePair>()
  const add = (a: Card, b: Card): ComparePair => {
    const [x, y] = a.id < b.id ? [a, b] : [b, a]
    const slug = compareSlug(x.id, y.id)
    const pair = pairs.get(slug) ?? { slug, a: x.id, b: y.id, siblings: false }
    pairs.set(slug, pair)
    return pair
  }
  for (const card of open) {
    const other = closestSibling(catalog, card, open)
    if (other) add(card, other).siblings = true
  }
  for (const [x, y] of MATCHUPS) {
    const a = open.find((c) => c.id === x)
    const b = open.find((c) => c.id === y)
    if (a && b && a.business === b.business) add(a, b)
  }
  return [...pairs.values()].sort((x, y) => x.slug.localeCompare(y.slug))
}

// `_redirects` lines: either order of a pair's cards reaches its page, and a
// comparison no longer built goes to its first card's page that still
// exists (or the list of comparisons).
export function comparisonRedirects(
  catalog: Catalog,
  pairs: ComparePair[],
): string[] {
  const built = new Set(pairs.map((p) => p.slug))
  const ids = new Set(catalog.cards.map((c) => c.id))
  const retired = RETIRED_COMPARISONS.filter((s) => !built.has(s)).flatMap(
    (slug) => {
      const [a = '', b = ''] = slug.split('-vs-')
      const to = ids.has(a)
        ? `/cards/${a}`
        : ids.has(b)
          ? `/cards/${b}`
          : '/compare/'
      return [`/compare/${slug} ${to}`, `/compare/${b}-vs-${a} ${to}`]
    },
  )
  return [
    ...pairs.map((p) => `/compare/${p.b}-vs-${p.a} /compare/${p.slug}`),
    ...retired,
  ]
}

export type Comparison = CardComparison & { pair: ComparePair }

// At typical U.S. spending and earnrate's default point values: the pages
// are the same for everyone.
export function comparer(catalog: Catalog, today: string) {
  const compare = comparisonKit(catalog, today)
  return function comparePair(pair: ComparePair): Comparison {
    const a = catalog.cards.find((c) => c.id === pair.a)
    const b = catalog.cards.find((c) => c.id === pair.b)
    if (!a || !b) throw new Error(`compare: unknown card in ${pair.slug}`)
    return { pair, ...compare(a, b) }
  }
}
