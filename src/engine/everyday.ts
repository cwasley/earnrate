// The everyday purchases every surface lists. Imports nothing, so merchant
// matching can read them too.

// `merchant` is a merchant id.
// `phrase` is the label mid-sentence, when lowercasing a category's label or
// keeping a store's name isn't it; `search` is what its quick pick searches
// for, when the label isn't it.
// `travel` makes a category row rank booking with each card's own travel
// site too (`travelSources`): `lodging` for hotels and stays, `flights` for
// flights (where a card's rate on all travel counts too). `category` is the
// direct booking it's named for, which its quick pick and pages use, so the
// row and its quick pick pick the same card.
export type CheatSheetItem = { phrase?: string; search?: string } & (
  | { label: string; category: string; travel?: 'lodging' | 'flights' }
  | { label: string; merchant: string }
)

// The everyday kinds of purchase: the cheat sheet's rows and the site's
// quick picks.
export const EVERYDAY_PURCHASES: CheatSheetItem[] = [
  { label: 'Groceries', category: 'grocery.supermarket' },
  { label: 'Dining', category: 'dining' },
  { label: 'Gas', category: 'gas' },
  { label: 'Amazon', merchant: 'amazon' },
  { label: 'Costco', merchant: 'costco' },
  {
    label: 'Flights & travel',
    category: 'travel.flights',
    travel: 'flights',
    phrase: 'flights and travel',
    search: 'Flights',
  },
  { label: 'Hotels', category: 'travel.hotels', travel: 'lodging' },
  {
    label: 'Streaming (Netflix)',
    merchant: 'netflix',
    phrase: 'streaming (Netflix)',
  },
  { label: 'Drugstores', category: 'drugstore' },
  { label: 'Everything else', category: 'other' },
]

// The store in a label like "Streaming (Netflix)": what's spent or searched
// for there, the label naming the kind of purchase. Null without one.
export const namedStore = (label: string) =>
  /\((.+)\)$/.exec(label.trim())?.[1] ?? null
