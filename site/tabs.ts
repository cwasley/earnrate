// The app's tabs, in order, and where each opens from another page. The
// static pages' header links to them by these names.
export const TABS = [
  { id: 'best', name: 'At a store', href: '/#best' },
  { id: 'spending', name: 'Best setups', href: '/#spending' },
  { id: 'wallet', name: 'My wallet', href: '/#wallet' },
] as const

export type Tab = (typeof TABS)[number]['id']

// The tab a home page address opens on. The home page's first-paint script
// (site/index.html) repeats this so the right tab shows before the app has
// loaded; tests/first-paint.test.ts keeps the two in step.
export function tabFor(hash: string, holdsCards: boolean): Tab {
  if (hash.length <= 1) return holdsCards ? 'wallet' : 'best'
  const params = new URLSearchParams(hash.slice(1))
  if (params.has('spending') || params.has('whatif')) return 'spending'
  if (params.has('wallet') && params.get('wallet') === '') return 'wallet'
  return 'best'
}

// The address for a tab and search. The first tab with no search keeps
// #best for someone with saved cards, so reloading it doesn't land on My
// wallet.
export function tabHash(tab: Tab, query: string, holdsCards: boolean): string {
  if (tab !== 'best') return `#${tab}`
  if (query !== '')
    return `#best=${encodeURIComponent(query).replace(/%20/g, '+')}`
  return holdsCards ? '#best' : ''
}

// How a change reached the address: a chip, a search sent or a tab
// ('sent'), a name typed out in full ('typed'), or anything else, like Back
// or a link ('none').
export type Change = 'sent' | 'typed' | 'none'

// Whether a new address adds a step Back returns to. Each sent change does;
// typing adds one step for its first answer and rewrites that step as more
// is typed. `typedHere`: the current step came from typing.
export function addsStep(
  change: Change,
  typedHere: boolean,
  from: string,
  to: string,
): boolean {
  if (from === to || change === 'none') return false
  return change === 'sent' || !typedHere
}
