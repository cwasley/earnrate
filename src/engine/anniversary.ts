import type { Credit } from '../schema/card.ts'
import type { AccountTerms } from '../schema/perks.ts'
import type { WalletCard } from '../schema/wallet.ts'
import { openedOn } from './intro.ts'
import { addDays, isAnniversary, olderThan, periodKey } from './periods.ts'

// Node-free, and small: card pages on earnrate.dev run it without the catalog.

// The card's anniversary as MM-DD: the saved one, or from the day it opened.
export const anniversaryOf = (held: WalletCard): string | null =>
  held.anniversary ?? openedOn(held)?.slice(5) ?? null

// A real date for MM-DD in `year`: Feb 29 falls on Feb 28 in other years.
export function onYear(year: number, mmdd: string): string {
  const date = `${String(year)}-${mmdd}`
  if (mmdd !== '02-29') return date
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  return leap ? date : `${String(year)}-02-28`
}

// The card's first anniversary on or after `day`; null when neither it nor
// the opening day is saved.
export function anniversaryFrom(held: WalletCard, day: string): string | null {
  const mmdd = anniversaryOf(held)
  if (mmdd === null || !isAnniversary(mmdd)) return null
  const year = Number(day.slice(0, 4))
  const first = onYear(year, mmdd)
  return first >= day ? first : onYear(year + 1, mmdd)
}

// The last day an account opened before the new terms can have its first
// anniversary under them.
export const lastDay = (terms: AccountTerms) =>
  addDays(onYear(Number(terms.from.slice(0, 4)) + 1, terms.from.slice(5)), -1)

type OwnCredits = Pick<Credit, 'id' | 'period'>[]

// Credit saved as used in a period that began once the new terms would have
// started: only a cardholder who opted out has one.
const usedSince = (
  terms: AccountTerms,
  credits: OwnCredits,
  held: WalletCard,
  day: string,
) =>
  terms.ends.some((id) => {
    const usage = held.credit_usage?.[id]
    const period = credits.find((c) => c.id === id)?.period
    if (!usage || usage.used <= 0 || period === undefined) return false
    const last = periodKey(period, day, null)
    return last !== null && olderThan(usage, last)
  })

// Days after the opening day's anniversary by which the next billing cycle
// has begun.
const CYCLE_DAYS = 31

// `day` is the first day of the new terms for an account opened before them,
// null when the wallet doesn't tell it. With `sure`, only the opening day is
// saved and the issuer counts from the next billing cycle: they start after
// `day`, by `sure`. `moved`: such an account, now on the new terms. `kept`:
// its holder opted out.
export type Standing = {
  terms: AccountTerms
  on: 'new' | 'earlier'
  day: string | null
  sure?: string
  moved?: true
  kept?: true
}

// Which terms someone has on `date`, a day the new ones have started:
// `held` null for a card they don't have, which would open on them.
export function standingUnder(
  terms: AccountTerms,
  credits: OwnCredits,
  held: WalletCard | null,
  date: string,
): Standing {
  if (held === null || (openedOn(held) ?? '') >= terms.from)
    return { terms, on: 'new', day: null }
  const day = anniversaryFrom(held, terms.from)
  const sure =
    day !== null &&
    terms.anniversary === 'next_statement' &&
    held.anniversary === undefined
      ? addDays(day, CYCLE_DAYS)
      : undefined
  const starts = sure ?? day
  const when = { terms, day, ...(sure === undefined ? {} : { sure }) }
  if (
    terms.opt_out &&
    usedSince(terms, credits, held, starts ?? lastDay(terms))
  )
    return { terms, on: 'earlier', day: null, kept: true }
  return date < (starts ?? addDays(lastDay(terms), 1))
    ? { ...when, on: 'earlier' }
    : { ...when, on: 'new', moved: true }
}
