// The short codes earnrate.dev's links name things by (/rate's reports,
// /sheet's cheat sheets, /move's wallets): cards, categories, memberships,
// currencies, pick options, statement credits and activations, each by a
// four-character code made from its id. Node-free: the site and the iPhone
// app's engine read links with these same tables.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { WalletCard } from '../schema/wallet.ts'
import { choicePeriod, periodKey } from './periods.ts'
import { heldOn } from './wallet-on.ts'

// Codes never change once a link carries them. If a new id's code is taken
// in its kind (tests/rate-link.test.ts fails), pin the new id to an unused
// code here, as "kind:id": "code"; never re-pin an id that's been shipped.
const PINNED: Record<string, string> = {}

export type CodeKind =
  | 'card'
  | 'category'
  | 'membership'
  | 'currency'
  | 'choice'
  | 'option'
  | 'credit'
  | 'activation'

// FNV-1a, 32 bits, to four base-36 characters.
export function shortCode(kind: CodeKind, id: string): string {
  const pinned = PINNED[`${kind}:${id}`]
  if (pinned !== undefined) return pinned
  let h = 0x811c9dc5
  for (const ch of `${kind}:${id}`) {
    h ^= ch.charCodeAt(0)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return (h % 36 ** 4).toString(36).padStart(4, '0')
}

export const optionKey = (choice: string, option: string) =>
  `${choice}/${option}`

// A card's statement credits and free nights share one id space.
export const creditIds = (card: Catalog['cards'][number]) => [
  ...card.credits.map((c) => c.id),
  ...card.free_nights.map((n) => n.id),
]

// Every code in use, by kind, to read a link back; a code two ids share in
// one kind reads as neither.
export function codeTables(catalog: Catalog) {
  const table = (kind: CodeKind, ids: string[]) => {
    const map = new Map<string, string | null>()
    for (const id of ids) {
      const c = shortCode(kind, id)
      map.set(c, map.has(c) && map.get(c) !== id ? null : id)
    }
    return map
  }
  return {
    card: table(
      'card',
      catalog.cards.map((c) => c.id),
    ),
    category: table(
      'category',
      catalog.categories.map((c) => c.id),
    ),
    membership: table(
      'membership',
      catalog.memberships.map((m) => m.id),
    ),
    currency: table(
      'currency',
      catalog.currencies.map((c) => c.id),
    ),
  }
}

// The one option of a card's choices that `code` names, or null.
export function optionByCode(
  card: Card,
  code: string,
): { choice: Card['choices'][number]; option: string } | null {
  const found = card.choices.flatMap((choice) =>
    Object.keys(choice.options)
      .filter((o) => shortCode('option', optionKey(choice.id, o)) === code)
      .map((option) => ({ choice, option })),
  )
  return found.length === 1 ? (found[0] ?? null) : null
}

// The one choice of a card that `code` names.
export function choiceByCode(card: Card, code: string): string | null {
  const found = card.choices.filter((c) => shortCode('choice', c.id) === code)
  return found.length === 1 ? (found[0]?.id ?? null) : null
}

// The one statement credit or free night of a card that `code` names.
export function creditByCode(card: Card, code: string): string | null {
  const found = creditIds(card).filter((c) => shortCode('credit', c) === code)
  return found.length === 1 ? (found[0] ?? null) : null
}

// The one activation rule of a card that `code` names.
export function activationByCode(card: Card, code: string): string | null {
  const found = card.rules.filter(
    (r) =>
      r.requires?.activation === true && shortCode('activation', r.id) === code,
  )
  return found.length === 1 ? (found[0]?.id ?? null) : null
}

// The period a card's picks are filed under on `date`, as My wallet files
// them; null when its picks run on different schedules.
export const pickPeriod = (card: Card, date: string) => {
  const period = choicePeriod(card)
  return period === null ? null : periodKey(period, date, null)
}

// The picks the engine uses on `date`, by choice: none from an earlier
// period.
export function currentPicks(
  card: Card,
  held: WalletCard,
  date: string,
): Record<string, string[]> {
  const { chosen } = heldOn(card, held, date)
  if (!chosen) return {}
  return Object.fromEntries(
    card.choices.flatMap((choice) => {
      const current =
        choice.period === 'until_changed' ||
        chosen.period === periodKey(choice.period, date, null)
      const picks = (chosen.picks[choice.id] ?? []).filter(
        (o) => o in choice.options,
      )
      return current && picks.length > 0 ? [[choice.id, picks]] : []
    }),
  )
}

// Activations of rules that haven't ended by `date`.
export const liveActivations = (card: Card, held: WalletCard, date: string) =>
  card.rules
    .filter(
      (r) =>
        r.requires?.activation === true &&
        held.activated.includes(r.id) &&
        (r.valid_to === undefined || r.valid_to >= date),
    )
    .map((r) => r.id)

// A real calendar day written YYYY-MM-DD.
export const realDate = (d: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d
