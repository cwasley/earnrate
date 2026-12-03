// "Your cards changed": the iPhone app's notification after it takes a new
// card data release, and its What changed list, both from the change
// record the catalog carries. Worked out on the phone from the saved cards;
// nothing about them is sent anywhere. Node-free.
import type { Catalog } from '../schema/catalog.ts'
import { compareDataVersions } from '../schema/changes.ts'
import {
  changeWhat,
  datedChanges,
  HOLDER_NEWS_DAYS,
  type DatedChange,
} from './changes.ts'
import { addDays } from './periods.ts'
import { capitalize, hostname, listed, shortDate } from './text.ts'

// A saved card and the day from which its changes are news: the day it was
// saved, or for one saved before the app kept that, the day the app
// started watching.
export type WatchedCard = { id: string; since: string }

export type CardChange = {
  id: string // stays the same for the same change
  cardId: string
  card: string // "Amex Gold"
  what: string // "Annual fee: $70 → $195"
  date: string // "Jan 1, 2027": when it took effect if the issuer said, else when earnrate recorded it
  source: { url: string; label: string } | null
}

export type CardNews = {
  title: string
  body: string
  cardIds: string[]
}

// The terms a holder's card has, in the shapes changeWhat words: a fee, or
// a whole rule, credit or spend bonus (`rules.dining`). Welcome offers,
// first-year fees and closed applications are for new applicants, and a
// watched offer has its own notification.
const WHOLE_FIELDS = new Set(['annual_fee', 'foreign_transaction_fee'])
const ITEM_FIELDS = new Set(['rules', 'credits', 'milestones'])

function holderTerm(field: string | undefined): boolean {
  const parts = field?.split('.') ?? []
  const [kind = ''] = parts
  return parts.length === 1
    ? WHOLE_FIELDS.has(kind)
    : parts.length === 2 && ITEM_FIELDS.has(kind)
}

// Only issuer changes count. The catalog's change record also holds
// earnrate's corrections, and its other causes (terms recorded late,
// wording, quotes, re-checks) never reach the app's catalog.
function issuerChangesTo(catalog: Catalog, ids: Set<string>): DatedChange[] {
  return datedChanges(catalog.changes ?? []).filter((d) => {
    const [cardId] = d.change.cards ?? []
    return (
      d.change.cause === 'issuer' &&
      cardId !== undefined &&
      ids.has(cardId) &&
      holderTerm(d.change.field)
    )
  })
}

function cardChange(
  catalog: Catalog,
  d: DatedChange,
  shortName: (id: string) => string,
): CardChange | null {
  const cardId = d.change.cards?.[0] ?? ''
  let what: string
  try {
    what = capitalize(changeWhat(catalog, d.change))
  } catch {
    return null
  }
  const url = d.change.source
  return {
    id: `${d.version}:${cardId}:${d.change.field ?? ''}`,
    cardId,
    card: shortName(cardId),
    what,
    date: shortDate(d.change.effective ?? d.date),
    source: url === undefined ? null : { url, label: hostname(url) },
  }
}

// The issuer changes to the saved cards that reached the card data in the
// last HOLDER_NEWS_DAYS, newest first, as the What changed list shows them.
export function recentCardChanges(
  catalog: Catalog,
  cardIds: string[],
  today: string,
  shortName: (id: string) => string,
): CardChange[] {
  const from = addDays(today, -HOLDER_NEWS_DAYS)
  return issuerChangesTo(catalog, new Set(cardIds))
    .filter((d) => d.date <= today && d.date >= from)
    .flatMap((d) => cardChange(catalog, d, shortName) ?? [])
}

// After the phone moves from card data `after` to the catalog's: one
// notification for the issuer changes in the releases it hadn't had, to
// cards saved on or before the day each change reached the data, so a new
// install or a card just added never hears about older ones. Not held
// back by a release dated after the phone's today (a time zone behind):
// the next release would leave it out. Null when there's nothing to tell.
export function cardNews(
  catalog: Catalog,
  cards: WatchedCard[],
  after: string,
  shortName: (id: string) => string,
): CardNews | null {
  const since = new Map(cards.map((c) => [c.id, c.since]))
  const news = issuerChangesTo(catalog, new Set(since.keys()))
    .filter((d) => {
      const from = since.get(d.change.cards?.[0] ?? '')
      return (
        compareDataVersions(d.version, after) > 0 &&
        from !== undefined &&
        d.date >= from
      )
    })
    .flatMap((d) => cardChange(catalog, d, shortName) ?? [])
  const cardIds = [...new Set(news.map((n) => n.cardId))]
  const [first] = news
  if (first === undefined) return null
  if (cardIds.length === 1) {
    const more = news.length - 1
    return {
      title: first.card,
      body:
        more === 0
          ? first.what
          : `${first.what}, and ${String(more)} more ${more === 1 ? 'change' : 'changes'}`,
      cardIds,
    }
  }
  return {
    title: `${String(cardIds.length)} of your cards changed`,
    body: listed(
      cardIds.length > 4
        ? [
            ...cardIds.slice(0, 3).map(shortName),
            `${String(cardIds.length - 3)} more`,
          ]
        : cardIds.map(shortName),
    ),
    cardIds,
  }
}
