import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import {
  brandUse,
  perkCountedText,
  perkDollars,
  perksAdded,
  shortBrand,
  type BrandUse,
} from './brand-use.ts'
import { ALL_PERSONAL_CARDS, matchesFilters } from './explore.ts'
import { nightStates, usedCreditsYear } from './credits.ts'
import { daysBetween, isAnniversary } from './periods.ts'
import {
  addedLikeWithLike,
  directBookingFor,
  directBookingText,
  projectedWallet,
  simulateSingles,
  simulateWallet,
  typicalSpendLines,
  type DirectBooking,
  type ResolvedLine,
  type Simulation,
} from './simulate.ts'
import { roundCents, shortCardName } from './text.ts'

// Node-free: earnrate.dev runs it in the browser.

// A fee card shows up this many days before its anniversary, and stays
// until this many after: the fee posts on the statement after it.
export const RENEWAL_BEFORE = 30
export const RENEWAL_AFTER = 15

// The card's anniversary as MM-DD: the saved one, or from the day it opened.
export function anniversaryOf(held: WalletCard): string | null {
  return (
    held.anniversary ?? (held.opened ?? held.bonus?.opened)?.slice(5) ?? null
  )
}

const openedOf = (held: WalletCard) => held.opened ?? held.bonus?.opened ?? null

// A real date for MM-DD in `year`: Feb 29 falls on Feb 28 in other years.
function onYear(year: number, mmdd: string): string {
  const date = `${String(year)}-${mmdd}`
  if (mmdd !== '02-29') return date
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  return leap ? date : `${String(year)}-02-28`
}

// The renewal date near `today`, from RENEWAL_BEFORE days ahead back to
// RENEWAL_AFTER days past; null outside that, without an anniversary, or
// before the account's first year is nearly over.
export function renewalDue(held: WalletCard, today: string): string | null {
  const mmdd = anniversaryOf(held)
  if (mmdd === null || !isAnniversary(mmdd)) return null
  const opened = openedOf(held)
  const year = Number(today.slice(0, 4))
  for (const y of [year - 1, year, year + 1]) {
    const due = onYear(y, mmdd)
    const days = daysBetween(today, due)
    if (days > RENEWAL_BEFORE || days < -RENEWAL_AFTER) continue
    if (opened !== null && daysBetween(opened, due) < 300) continue
    return due
  }
  return null
}

// The yearly fee that posts at `due`, and the first year's lower one when
// this is the first renewal at the full fee.
export function renewalFee(
  card: Card,
  held: WalletCard | null,
  due: string,
): { fee: number; firstYearFee: number | null } {
  const fee = card.annual_fee ?? 0
  const opened = held ? openedOf(held) : null
  return {
    fee,
    firstYearFee:
      opened !== null &&
      daysBetween(opened, due) < 400 &&
      (card.first_year_fee ?? fee) < fee
        ? (card.first_year_fee ?? 0)
        : null,
  }
}

export type Spending = {
  lines: ResolvedLine[]
  typical: boolean // rough U.S. amounts, not the person's own
  none?: string[] // merchants the person entered $0 for
}

export type Renewal = {
  cardId: string
  due: string // YYYY-MM-DD, approximate
  fee: number // the yearly fee that's coming
  // The first year's lower fee, when this renewal is the first at the full one.
  firstYearFee: number | null
  // What the wallet earns a year with the card, beyond what it would without
  // it (its other cards picking up the spending). Alone, against the best
  // no-fee card.
  rewardsAdded: number
  credits: number // its statement credits and free nights the cardholder uses, a year
  freeNights: number // the part of credits from free nights at their cap, "up to"
  ownNights: number // the part from nights at the cardholder's own value
  // Free nights the cardholder hasn't said they use or don't: not in net.
  nightsNotCounted: number
  nightsNotCountedOwn: boolean // all at the cardholder's value, not "up to"
  // Nights not skipped with no cap and no value of the cardholder's.
  nightsUnvalued: number
  // Its own airline, hotel or store: the spending counted there, in
  // rewardsAdded, and the checked bags it makes free. Null for other cards.
  brand: {
    name: string // "Southwest"
    use: BrandUse
    perks: string[] // how the bags were counted, or why not
  } | null
  bags: number // whole dollars a year
  // rewardsAdded + credits + bags - fee. Beside other cards it's the fee
  // section's whole-dollar figure next to them (`feeNet`).
  net: number
  walletRewards: number // what the wallet earns a year with the card
  // Said with rewardsAdded when it books a travel line direct for every
  // card (`addedLikeWithLike`): "Counts flights booked direct, …".
  direct: string | null
  against: string | null // the no-fee card compared with, for a card held alone
  typical: boolean
}

// The year after `due` with the card and without it: the wallet's other
// cards picking up its spending, or, held alone, the best no-fee card
// (`against`). What it adds is `withCard.rewards` less `without.rewards`,
// like with like beside other cards (`direct`, `addedLikeWithLike`); `whole`
// is the wallet with it, each card at its best, for whole-wallet figures.
// `parts`: each line's cards and rates (`LineResult.parts`).
export function renewalRuns(
  catalog: Catalog,
  wallet: Wallet,
  card: Card,
  due: string,
  spending: Spending,
  parts = false,
): {
  withCard: Simulation
  without: Simulation | null
  against: string | null
  direct: DirectBooking | null
  whole: Simulation
  // Another way of booking the lines, if it was tried; never rerun here.
  tried: (
    lines: ResolvedLine[],
  ) => { withCard: Simulation; without: Simulation } | null
} {
  const projected = projectedWallet(wallet, catalog, due)
  const ids = projected.cards.map((c) => c.id)
  const withCard = simulateWallet(
    catalog,
    projected,
    spending.lines,
    due,
    ids,
    'you',
    parts,
  )
  const others = projected.cards.filter((c) => c.id !== card.id)
  let without = null
  let against: string | null = null
  if (others.length > 0) {
    const rest = { ...projected, cards: others }
    const restIds = ids.filter((id) => id !== card.id)
    const ways = new Map<
      string,
      { withCard: Simulation; without: Simulation }
    >()
    const on = (lines: ResolvedLine[]) => {
      const run = {
        withCard: simulateWallet(
          catalog,
          projected,
          lines,
          due,
          ids,
          'you',
          parts,
        ),
        without: simulateWallet(
          catalog,
          rest,
          lines,
          due,
          restIds,
          'you',
          parts,
        ),
      }
      ways.set(wayKey(lines), run)
      return run
    }
    const today = {
      withCard,
      without: simulateWallet(
        catalog,
        rest,
        spending.lines,
        due,
        restIds,
        'you',
        parts,
      ),
    }
    const added = addedLikeWithLike(
      catalog,
      spending.lines,
      today.without,
      today.withCard,
      on,
      (way) =>
        directBookingFor(
          catalog,
          rest,
          spending.lines,
          way,
          today.without,
          due,
        ),
    )
    return {
      withCard: added.withCard,
      without: added.without,
      against: null,
      direct: added.direct,
      whole: today.withCard,
      tried: (lines) => ways.get(wayKey(lines)) ?? null,
    }
  } else {
    const noFee = catalog.cards.filter(
      (c) =>
        matchesFilters(c, {
          ...ALL_PERSONAL_CARDS,
          business: card.business,
          noAnnualFee: true,
        }) &&
        c.requires_membership === undefined &&
        c.network !== 'store',
    )
    const [best] = simulateSingles(catalog, noFee, spending.lines, {
      filters: { ...ALL_PERSONAL_CARDS, noAnnualFee: true },
      memberships: wallet.memberships,
      valuations: wallet.valuations,
      start: due,
      parts,
    })
    if (best) {
      without = best
      const bestId = best.cards[0]?.cardId
      const bestCard = catalog.cards.find((c) => c.id === bestId)
      against = bestCard ? shortCardName(bestCard.name) : null
    }
  }
  return {
    withCard,
    without,
    against,
    direct: null,
    whole: withCard,
    tried: () => null,
  }
}

const wayKey = (lines: ResolvedLine[]) =>
  lines.map((l) => (l.direct === true ? 'd' : 's')).join('')

// What covers a fee in whole dollars, each part rounded as it's shown, so
// they add up to the figure on every surface.
export const coveredDollars = (parts: {
  credits: number
  points: number
  earning: number
  perks: number
}): number =>
  Math.round(parts.credits) +
  Math.round(parts.points) +
  Math.round(parts.earning) +
  Math.round(parts.perks)

// What a card adds beside the person's others, split into the points it
// gives every year and the rest. Never below zero.
export function addedParts(
  extra: number,
  everyYear: number,
): { points: number; earning: number } {
  const total = Math.max(0, extra)
  const points = Math.min(total, Math.max(0, everyYear))
  return { points, earning: total - points }
}

export const rewardsAddedBy = (runs: {
  withCard: Simulation
  without: Simulation | null
}) => roundCents(runs.withCard.rewards - (runs.without?.rewards ?? 0))

// Whether a fee card still pays for itself, for the year after `due`.
export function renewalCheck(
  catalog: Catalog,
  wallet: Wallet,
  card: Card,
  due: string,
  spending: Spending = {
    lines: typicalSpendLines(catalog),
    typical: true,
  },
  // False counts the spending as given and no checked bags.
  countBrand = true,
): Renewal {
  const held = wallet.cards.find((c) => c.id === card.id)
  const use = countBrand ? brandUse(catalog, card, spending) : null
  const runs = renewalRuns(
    catalog,
    wallet,
    card,
    due,
    use === null ? spending : { ...spending, lines: use.lines },
  )
  const perks =
    use === null
      ? []
      : perksAdded(catalog, card.id, use.brand, use.trips, wallet.cards, due)
  const bags = perkDollars(perks)
  const { against } = runs
  // From the saved card: projectedWallet drops credit usage, which is how
  // a credit that needs no enrolling is confirmed in use.
  const used = held
    ? usedCreditsYear(catalog, card, held, due, wallet.valuations)
    : null
  const credits = used?.yearly ?? 0
  const nights = nightStates(catalog, wallet.valuations, card, held ?? null)
  const notCounted = nights.filter(
    (n) => !n.confirmed && !n.skipped && n.worth !== null,
  )
  const extra = rewardsAddedBy(runs)
  const rewardsAdded = against === null ? Math.max(0, extra) : extra
  const everyYear = runs.withCard.yearlyPoints
    .filter((y) => y.cardId === card.id)
    .reduce((sum, y) => sum + y.value, 0)
  const { fee, firstYearFee } = renewalFee(card, held ?? null, due)
  return {
    cardId: card.id,
    due,
    fee,
    firstYearFee,
    rewardsAdded,
    credits,
    freeNights: used?.nights ?? 0,
    ownNights: used?.ownNights ?? 0,
    nightsNotCounted: roundCents(
      notCounted.reduce((sum, n) => sum + (n.worth ?? 0), 0),
    ),
    nightsNotCountedOwn:
      notCounted.length > 0 && notCounted.every((n) => n.own !== null),
    nightsUnvalued: nights.filter((n) => !n.skipped && n.worth === null).length,
    brand:
      use === null
        ? null
        : {
            name: shortBrand(use.brand),
            use,
            perks: perks
              .filter((p) => p.full > 0)
              .map((p) => perkCountedText(use.brand, p)),
          },
    bags,
    net:
      against === null
        ? coveredDollars({
            credits,
            ...addedParts(extra, everyYear),
            perks: bags,
          }) - Math.round(fee)
        : roundCents(rewardsAdded + credits + bags - fee),
    walletRewards: runs.whole.rewards,
    direct: runs.direct === null ? null : directBookingText(runs.direct),
    against,
    typical: spending.typical,
  }
}
