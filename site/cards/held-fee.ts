// "Is the fee worth it?" on the page of a card the visitor holds, next to a
// no-fee 2% card only: their other cards need the whole catalog, which this
// page doesn't load. It counts the credits they've marked used.
import { standingUnder } from '../../src/engine/anniversary.ts'
import { heldMarks, heldNights } from '../../src/engine/credit-marks.ts'
import type { FeeCheckBasis } from '../../src/engine/fee-check.ts'
import { creditWorth } from '../../src/engine/held-text.ts'
import type { SpendingRangeId } from '../../src/engine/spending-range.ts'
import { capitalize, FREE_NIGHT_NAME } from '../../src/engine/text.ts'
import type { WalletCard } from '../../src/schema/wallet.ts'
import type { HeldFeeData } from '../../scripts/pages/fee-worth.ts'
import type { Row } from '../app/spending-rows.ts'

// `wallet` as stored, not checked: the schemas would make up most of the
// script.
export type SavedHere = {
  wallet: unknown
  rows: Row[] | null // amounts by category
  range: SpendingRangeId | null
}

export type HeldFee =
  | { kind: 'year'; basis: FeeCheckBasis; note: string | null }
  | { kind: 'amounts' | 'values' | 'error' }

const fields = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {}
const ids = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((x) => typeof x === 'string') : []

const dollars = (value: unknown): Record<string, number> =>
  Object.fromEntries(
    Object.entries(fields(value)).filter(
      (e): e is [string, number] => typeof e[1] === 'number' && e[1] > 0,
    ),
  )

// The card as saved, with only what says which credits are in use and what
// a free night is worth.
function heldCard(wallet: unknown, id: string): WalletCard {
  const { cards } = fields(wallet)
  const saved = fields(
    Array.isArray(cards) ? cards.find((c) => fields(c).id === id) : null,
  )
  return {
    id,
    cap_usage: {},
    activated: [],
    enrolled: ids(saved.enrolled),
    skipped_credits: ids(saved.skipped_credits),
    credit_usage: fields(saved.credit_usage) as NonNullable<
      WalletCard['credit_usage']
    >,
    night_values: dollars(saved.night_values),
    ...(typeof saved.opened === 'string' ? { opened: saved.opened } : {}),
    ...(typeof saved.anniversary === 'string'
      ? { anniversary: saved.anniversary }
      : {}),
  }
}

// Null for a value only the catalog can look up.
function centsOf(data: HeldFeeData, wallet: unknown): number | null {
  const own = fields(fields(wallet).valuations)[data.currency]
  if (own === undefined) return data.cents
  const { value, redemption } = fields(own)
  const cents = typeof own === 'number' ? own : value
  if (typeof cents === 'number') return cents
  return redemption === undefined ? data.cents : null
}

// The year with each free night the holder has put a value on counted at it,
// listed as the engine lists them: after the credits, the most first.
function atOwnNights(
  { basis, valued }: HeldFeeData['years'][number],
  marked: HeldFeeData['marked'],
  own: Record<string, number>,
): FeeCheckBasis {
  const isNight = (id: string) => marked.free_nights.some((n) => n.id === id)
  const nights = marked.free_nights.flatMap(({ id }) => {
    const known = basis.credits.find((c) => c.id === id)
    const yearly = own[id]
    if (yearly === undefined) return known ? [known] : []
    return [
      {
        id,
        name: capitalize(FREE_NIGHT_NAME),
        worth: creditWorth({ yearly, night: true }),
        yearly,
        used: false,
        skipped: false,
        membership: known?.membership ?? null,
      },
    ]
  })
  return {
    ...basis,
    credits: [
      ...basis.credits.filter((c) => !isNight(c.id)),
      ...nights.sort((a, b) => b.yearly - a.yearly),
    ],
    counted:
      valued !== null && nights.length === marked.free_nights.length
        ? { ...basis.counted, baseline: valued }
        : basis.counted,
  }
}

export function heldFee(
  data: HeldFeeData,
  saved: SavedHere,
  today: string,
): HeldFee {
  if (saved.rows !== null && saved.rows.length > 0) return { kind: 'amounts' }
  const cents = centsOf(data, saved.wallet)
  const held = heldCard(saved.wallet, data.cardId)
  const { since } = data
  const at = since && standingUnder(since.terms, since.credits, held, today)
  // Its credits end partway through the year, on a day of this holder's own:
  // the page has only whole years.
  if (at?.on === 'earlier' && at.day !== null) return { kind: 'error' }
  const year = (since && at?.on === 'new' ? since.years : data.years).find(
    (y) => y.cents === cents && y.range === saved.range,
  )
  if (year === undefined) return { kind: 'values' }
  const marks = heldMarks(data.marked, held)
  const basis = atOwnNights(year, data.marked, heldNights(data.marked, held))
  return {
    kind: 'year',
    note: year.note,
    basis: {
      ...basis,
      credits: basis.credits.map((c) => ({
        ...c,
        used: marks.used.includes(c.id),
        skipped: marks.skipped.includes(c.id),
      })),
    },
  }
}
