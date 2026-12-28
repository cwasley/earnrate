// A saved card's settings and its row in My wallet, in the words
// earnrate.dev and the iPhone app both show. Node-free.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { IsoDate } from '../schema/common.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import {
  behindPace,
  bonusStatus,
  firstPurchaseBonus,
  offerDays,
  onPace,
  type BonusStatus,
} from './bonus.ts'
import type { CreditChoice, CreditState, NightState } from './credits.ts'
import { activationGroup } from './evaluate.ts'
import { effectiveMemberships, pickRate } from './memberships.ts'
import { milestoneSummaries } from './milestones.ts'
import { offerTerms, withOfferDays } from './offers.ts'
import { openingOffer, savedOffer, windowOffer } from './opening-offer.ts'
import { inEffect } from './periods.ts'
import type { MonthAsk } from './repeat-bonus.ts'
import { ruleWhat } from './rule-text.ts'
import type { CardChoiceInfo } from './setup.ts'
import {
  capitalize,
  creditBack,
  creditTerms,
  currencyLabel,
  currencyName,
  freeNightText,
  freeNightValueText,
  LISTED_CREDIT_USED,
  listed,
  money,
  shortDate,
  wholeDollars,
  words,
} from './text.ts'

// "Grocery stores and American Red Cross, Oct 1 to Dec 31": an activation
// in the engine's words, with its dates. One activation can turn on several
// rules (a Freedom Flex quarter), so the label names every rule in its group.
export function activationLabel(
  catalog: Catalog,
  card: Card,
  ruleId: string,
): string {
  const rule = card.rules.find((r) => r.id === ruleId)
  if (!rule) return words(ruleId)
  const what = capitalize(
    listed(
      activationGroup(card, ruleId).flatMap((id) => {
        const r = card.rules.find((x) => x.id === id)
        return r ? [ruleWhat(catalog, r, card)] : []
      }),
    ),
  )
  return rule.valid_from !== undefined && rule.valid_to !== undefined
    ? `${what}, ${shortDate(rule.valid_from).replace(/, \d{4}$/, '')} to ${shortDate(rule.valid_to)}`
    : what
}

// When an activation the issuer hasn't opened yet opens: "Dec 15".
export const opensOn = (date: string) => shortDate(date).replace(/, \d{4}$/, '')

// "Bonus categories: the 2 you expect to spend the most in, this quarter".
// A choice already named for its category ("top category") isn't followed
// by "category" again. A rate choice says the rate a saved membership pays
// on it, as `pickRate` does: Customized Cash's "3.75% category" with a BofA
// Rewards tier.
export function pickLegend(
  catalog: Catalog,
  card: Card,
  wallet: Wallet,
  choice: CardChoiceInfo,
  today: string,
  quarter = true, // names it, unless the chips are under a tab that does
): string {
  const one = choice.pick === 1
  const has = effectiveMemberships(
    catalog,
    wallet.memberships,
    wallet.cards.map((h) => h.id),
  )
  const name = pickRate(catalog, card, choice.id, has, today).rate
  return `${capitalize(
    / categor(y|ies)$/.test(name)
      ? name
      : `${name} ${one ? 'category' : 'categories'}`,
  )}${
    choice.automatic
      ? `: the ${one ? 'one' : String(choice.pick)} you expect to spend the most in`
      : ''
  }${quarter && choice.period === 'quarter' ? ', this quarter' : ''}`
}

export const pickedCount = (picked: number, pick: number) =>
  `${String(picked)} of ${String(pick)} picked`

export const RENEWAL_DATE = 'Renewal date'

// What the renewal date is for, said under it.
export function anniversaryLabel(needsAnniversary: boolean, fee: boolean) {
  return needsAnniversary && fee
    ? 'When its annual fee posts; its yearly cap resets then too'
    : needsAnniversary
      ? 'Its yearly cap resets that day'
      : 'When its annual fee posts, so earnrate can check it still pays for itself first'
}

// The offer a bonus tracked from the day the account opened is saved at, or
// the one a saved bonus holds: none when its terms are the person's own, which
// no bank published.
export function offerLine(
  catalog: Catalog,
  card: Card,
  today: string,
  opened = '',
  saved?: WalletCard['bonus'],
): string {
  const now = card.welcome_offer
  const o = saved
    ? savedOffer(catalog, card, saved, today)
    : IsoDate.safeParse(opened).success
      ? openingOffer(catalog, card, opened)
      : now && inEffect(now, today)
        ? now
        : undefined
  if (!o) return ''
  const terms = {
    ...withOfferDays(catalog, card.id, o),
    days: offerDays(catalog, card.id, windowOffer(card, o)),
  }
  return `Published offer: ${offerTerms(terms, currencyName(catalog, card.currency))}.`
}

// "Welcome bonus: $1,200 of $4,000 · 41 days left"
export function bonusLine(
  catalog: Catalog,
  wallet: Wallet,
  held: WalletCard,
  today: string,
): string | null {
  const status = bonusStatus(catalog, wallet, held, today)
  if (!status) return null
  if (status.state === 'met') return 'Welcome bonus: met'
  if (status.state === 'expired') return 'Welcome bonus: deadline passed'
  if (firstPurchaseBonus(status))
    return 'Welcome bonus: qualifying purchase pending'
  if (status.spend === null) return 'Welcome bonus: tracking'
  const days =
    status.daysLeft === null ? '' : ` · ${String(status.daysLeft)} days left`
  return `Welcome bonus: ${wholeDollars(status.spent)} of ${wholeDollars(status.spend)}${days}`
}

// What's left of an open welcome bonus, what it comes to a month (a week
// in its last month), and whether the spending recorded so far keeps pace:
// "$2,300 to go by Mar 3, 2027, about $770 a month. You're on pace."
export type BonusPace = {
  behind: boolean
  text: string
  short: string // "About $770 a month, on pace"
}

const DAYS_A_MONTH = 365.25 / 12

export function bonusPace(
  status: BonusStatus,
  today: string,
): BonusPace | null {
  const { remaining, deadline, daysLeft } = status
  if (
    status.state !== 'open' ||
    remaining === null ||
    deadline === null ||
    daysLeft === null
  )
    return null
  const behind = behindPace(status, today)
  const verdict = behind
    ? 'behind pace'
    : onPace(status, today)
      ? 'on pace'
      : null
  const per =
    daysLeft > 31
      ? `${wholeDollars(remaining / (daysLeft / DAYS_A_MONTH))} a month`
      : daysLeft >= 7
        ? `${wholeDollars(remaining / (daysLeft / 7))} a week`
        : null
  const toGo = `${money(remaining)} to go`
  return {
    behind,
    text: `${toGo} by ${shortDate(deadline)}${per === null ? '' : `, about ${per}`}.${verdict === null ? '' : ` You're ${verdict}.`}`,
    short:
      per === null
        ? verdict === null
          ? toGo
          : capitalize(verdict)
        : `About ${per}${verdict === null ? '' : `, ${verdict}`}`,
  }
}

// The next spend milestone still ahead this period, or the last one reached.
export function milestoneLine(
  card: Card,
  held: WalletCard,
  today: string,
): string | null {
  const tracked = milestoneSummaries(card, held, today).filter((m) => m.tracked)
  const next = tracked.find((m) => m.spent < m.spend) ?? tracked.at(-1)
  if (!next) return null
  return next.spent >= next.spend
    ? `Spend bonus: ${wholeDollars(next.spend)} reached`
    : `Spend bonus: ${wholeDollars(next.spent)} of ${wholeDollars(next.spend)}`
}

export const RENEWAL_ASK = 'Add renewal date'

// A credit under Credit details: "$10 back each month at Dunkin'; this one
// runs through Nov 30."
export function creditDetailText(c: CreditState): string {
  return `${capitalize(creditBack(c))}${creditTerms(
    c.credit.min_amount === undefined
      ? {}
      : { min_amount: c.credit.min_amount },
  )}${c.until === null || c.by ? '' : `; this one runs through ${shortDate(c.until)}`}.${
    c.depends !== undefined || c.credit.valid_to === undefined
      ? ''
      : ` It ends after ${shortDate(c.credit.valid_to)}.`
  }${c.credit.note ? ` ${c.credit.note}` : ''}${c.depends ? ` ${c.depends}` : ''}${
    c.credit.listed ? ` ${LISTED_CREDIT_USED}.` : ''
  }`
}

// What a free night counts at, under Credit details: "An anniversary free
// night each year, up to 40,000 IHG One Rewards points: up to $200 at 0.5¢ a
// point."
export function nightDetailText(
  catalog: Catalog,
  card: Card,
  n: NightState,
  centsPerUnit: number,
): string {
  return `${capitalize(
    freeNightText(n.points, currencyLabel(catalog, card.currency)),
  )}${
    n.value === null
      ? ". It counts against the annual fee once you say what it's worth to you."
      : `: ${freeNightValueText(n.value, centsPerUnit)}.`
  }`
}

// A credit tile's worth: "$120/yr", or "up to $250" for a free night.
export const creditWorth = (c: Pick<CreditChoice, 'yearly' | 'night'>) =>
  c.yearly === null
    ? null
    : c.night
      ? `up to ${wholeDollars(c.yearly)}`
      : `${wholeDollars(c.yearly)}/yr`

export const PAST_CARDS_LEAD =
  "Banks limit who can earn a card's welcome bonus again. Add cards you've closed, and next-card answers say when you can."

export const TRANSFER_POINTS_ASK = 'I transfer points to airlines and hotels'
export const POINT_VALUE_RANGE = 'From 0.1¢ to 5¢ a point.'
export const cents = (n: number) => `${String(n)}¢`

// The months Cards you've had asks for, by the field they fill.
export const PAST_MONTH_LABELS: Record<MonthAsk['field'], string> = {
  bonus_received: 'Bonus posted',
  opened: 'Opened',
  closed: 'Closed',
}

// "Amex Gold: bonus posted", beside a note that asks for that month.
export const monthAskLabel = (name: string, field: MonthAsk['field']) =>
  `${name}: ${PAST_MONTH_LABELS[field].toLowerCase()}`
