const FIRST = 3

// The memberships the filters show before "N more": ones ticked or used by
// saved cards, or the first few when there are none. An item is a checkbox
// (one id) or a menu of tiers (one id each).
export function shownMemberships<T extends { ids: string[] }>(
  items: T[],
  ticked: string[],
  used: string[],
): { shown: T[]; more: T[] } {
  const relevant = new Set([...ticked, ...used])
  const matters = (i: T) => i.ids.some((id) => relevant.has(id))
  const shown = items.some(matters)
    ? items.filter(matters)
    : items.slice(0, FIRST)
  return { shown, more: items.filter((i) => !shown.includes(i)) }
}
