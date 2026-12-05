// Static pages' words for a rate that needs a card's own travel site
// (Chase Travel, Capital One Travel): the engine's reminder says the rest.
import type { ExploreEntry } from '../../src/engine/explore.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

// " via Citi Travel" after a rate that needs the site, else nothing.
export const viaSite = (e: Pick<ExploreEntry, 'through'> | undefined) =>
  e?.through ? ` via ${e.through.site}` : ''

// For a title naming cards that tie: their one site, "travel sites" for
// several, nothing when any of them earns it booked direct.
export function viaSites(tied: Pick<ExploreEntry, 'through'>[]): string {
  if (tied.length === 0 || tied.some((e) => !e.through)) return ''
  const sites = new Set(tied.map((e) => e.through?.site))
  return sites.size === 1 ? viaSite(tied[0]) : ' via travel sites'
}

// What the tied cards' reminders say, once: the one reminder they share,
// or one sentence for different sites.
export function tiedReminder(tied: ExploreEntry[]): string | null {
  if (tied.length === 0 || tied.some((e) => e.reminder === undefined))
    return null
  const said = [...new Set(tied.map((e) => e.reminder))]
  return said.length === 1
    ? (said[0] ?? null)
    : 'Each only when booked through its own travel site.'
}

// "Booked direct" or "Booked direct or at the hotel", as the engine's
// booked-direct line starts, for a list of the cards that earn the most
// without a travel site.
export const bookedDirectHeading = (category: string) =>
  `Booked direct${category === 'travel.hotels' ? ' or at the hotel' : ''}`

// The travel sites whose rates count for a kind of travel, by name, in the
// data's order.
export const siteNames = (catalog: Catalog): string[] => [
  ...new Set(
    (catalog.travelSites ?? [])
      .filter((s) => s.books.some((k) => k !== 'travel'))
      .map((s) => s.site),
  ),
]
