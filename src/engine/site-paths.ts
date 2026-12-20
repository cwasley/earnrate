// earnrate.dev's addresses, and which of them the iPhone app opens itself.
// The app's apple-app-site-association file (site/public/.well-known/)
// sends it /best/<store or category> (or protection guide), /cards/<card>,
// /compare/<a>-vs-<b>, /sheet#s=… and /move#…; appRoute reads those.
// Node-free, for the app's engine.
import { resolvePlace } from '../merchants/resolve.ts'
import type { Catalog } from '../schema/catalog.ts'

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’.+]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

type Category = Catalog['categories'][number]

// A category's page is /best/<this>.
export const categoryAddress = (cat: Category) =>
  cat.slug ?? slugify(cat.aliases[0] ?? cat.name)

// The hosts whose links the app opens.
export const APP_LINK_HOSTS = ['earnrate.dev', 'www.earnrate.dev']

export type AppRoute =
  | { kind: 'answer'; query: string }
  | { kind: 'card'; id: string }
  | { kind: 'protection'; id: 'phone' | 'rental' }
  | { kind: 'cards' }
  | { kind: 'compare'; a: string; b: string }
  | { kind: 'sheet'; fragment: string }
  | { kind: 'move'; fragment: string }
  | { kind: 'who-pays'; fragment: string }
  | { kind: 'none' }

// The /best/ pages that are protection guides, not stores, and the app's
// screen for each.
const PROTECTION_PAGES = new Map<string, 'phone' | 'rental'>([
  ['phone-protection', 'phone'],
  ['rental-car-coverage', 'rental'],
])

const LINK = /^https:\/\/([^/?#]+)(\/[^?#]*)?(?:\?[^#]*)?(?:#(.*))?$/i

// What a store's or category's page answers, as words the app's search
// box reads back to the same place.
function placeQuery(catalog: Catalog, slug: string): string | null {
  const merchant =
    catalog.merchants.overrides.find((m) => m.id === slug) ??
    catalog.merchants.seed.find((m) => m.id === slug)
  if (merchant) {
    const words = [merchant.name, ...merchant.aliases]
    return (
      words.find((w) => {
        const r = resolvePlace(catalog, w, null)
        return r.source !== 'none' && r.merchantId === merchant.id
      }) ?? merchant.name
    )
  }
  // The site sends a category's own name ("caterers") to its page's
  // address ("caterer") with a redirect, so a link may come either way.
  const named =
    catalog.categories.find((c) => categoryAddress(c) === slug) ??
    catalog.categories.find((c) => slugify(c.name) === slug)
  if (!named) return null
  const cat =
    named.page === undefined
      ? named
      : (catalog.categories.find((c) => c.id === named.page) ?? named)
  const words = [...cat.aliases, cat.name, cat.id]
  return (
    words.find((w) => {
      const r = resolvePlace(catalog, w, null)
      return r.source === 'category' && r.category === cat.id
    }) ?? null
  )
}

// Where an earnrate.dev link goes in the app; `none` for one it doesn't
// open (the system then leaves it to Safari).
export function appRoute(catalog: Catalog, url: string): AppRoute {
  const whoPays = /^https:\/\/earnrate\.dev\/who-pays#(p=[^#?\s]+)$/.exec(url)
  if (whoPays?.[1]) return { kind: 'who-pays', fragment: whoPays[1] }

  const m = LINK.exec(url.trim())
  if (!m) return { kind: 'none' }
  const host = (m[1] ?? '').toLowerCase()
  if (!APP_LINK_HOSTS.includes(host)) return { kind: 'none' }
  const path = (m[2] ?? '/').replace(/\/+$/, '')
  const fragment = m[3] ?? ''
  const [, first = '', second = '', ...rest] = path.split('/')
  let slug = ''
  try {
    slug = decodeURIComponent(second).toLowerCase()
  } catch {
    return { kind: 'none' }
  }
  if (rest.length > 0) return { kind: 'none' }
  switch (first) {
    case 'best': {
      if (slug === '') return { kind: 'none' }
      const protection = PROTECTION_PAGES.get(slug)
      if (protection) return { kind: 'protection', id: protection }
      const query = placeQuery(catalog, slug)
      return query === null ? { kind: 'none' } : { kind: 'answer', query }
    }
    case 'cards':
      if (slug === '') return { kind: 'cards' }
      return catalog.cards.some((c) => c.id === slug)
        ? { kind: 'card', id: slug }
        : { kind: 'cards' }
    case 'compare': {
      const known = (id: string) => catalog.cards.some((c) => c.id === id)
      for (
        let at = slug.indexOf('-vs-');
        at > 0;
        at = slug.indexOf('-vs-', at + 1)
      ) {
        const [a, b] = [slug.slice(0, at), slug.slice(at + 4)]
        if (a !== b && known(a) && known(b)) return { kind: 'compare', a, b }
      }
      return { kind: 'none' }
    }
    case 'sheet':
      return second === '' ? { kind: 'sheet', fragment } : { kind: 'none' }
    case 'move':
      return second === '' ? { kind: 'move', fragment } : { kind: 'none' }
    default:
      return { kind: 'none' }
  }
}
