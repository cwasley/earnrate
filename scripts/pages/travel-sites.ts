// Static pages' words for a rate that needs a card's own travel site
// (Chase Travel, Capital One Travel): the engine's reminder says the rest.
import type { ExploreEntry } from '../../src/engine/explore.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

export { viaSite, viaSites } from '../../src/engine/life-events.ts'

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
