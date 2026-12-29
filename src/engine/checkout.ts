// Credits taken off at checkout and store perks (data/perks.yaml): what the
// card files can't say. Node-free: earnrate.dev and the iPhone app run it.
import { merchantFamily } from '../merchants/resolve.ts'
import type { Card, Credit } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Network } from '../schema/common.ts'
import type { PerkCard, StorePerk } from '../schema/perks.ts'
import type { z } from 'zod'
import { sideOf } from './account-terms.ts'
import { creditWhere, merchantName } from './rule-text.ts'
import {
  type CreditSetup,
  creditBack,
  creditTermsAfter,
  listed,
  NETWORK_SHORT,
  shortDate,
} from './text.ts'

export const checkoutOf = (
  catalog: Catalog,
  cardId: string,
  creditId: string,
) =>
  catalog.perks?.checkout.find(
    (c) => c.card === cardId && c.credit === creditId,
  )

// How a credit is paid, for its words and its math: `called` is the
// issuer's name for it ("Uber Cash", or "Bilt Cash"), `checkout` that it comes off the
// total at checkout, `earnsOnRest` that the part it covers earns nothing
// (always so at checkout), `anyCard` the network whose cards all spend it,
// and `setup` the issuer's word for turning it on.
export type CreditKind = {
  called: string | null
  checkout: boolean
  earnsOnRest: boolean
  anyCard: z.infer<typeof Network> | null
  setup: CreditSetup
}

// Enrolled in, unless its issuer says to activate it (data/perks.yaml).
export function creditSetup(
  catalog: Catalog,
  cardId: string,
  creditId: string,
): CreditSetup {
  const found = catalog.perks?.activate.find(
    (a) => a.card === cardId && a.credits.includes(creditId),
  )
  return found
    ? {
        verb: found.verb ?? 'activate',
        with: found.with ?? null,
        ...(found.each === 'year' ? { yearly: true } : {}),
      }
    : { verb: 'enroll', with: null }
}

// The membership a credit needs that's free only for a trial and then paid
// for (`paid_after_trial` in data/perks.yaml), by its name; null for every
// other credit.
export function paidMembershipFor(
  catalog: Catalog,
  cardId: string,
  creditId: string,
): string | null {
  const found = catalog.perks?.activate.find(
    (a) =>
      a.card === cardId &&
      a.credits.includes(creditId) &&
      a.paid_after_trial === true,
  )
  return found?.with ?? null
}

export function creditKind(
  catalog: Catalog,
  card: Pick<Card, 'id'>,
  credit: Pick<Credit, 'id'>,
): CreditKind {
  const found = checkoutOf(catalog, card.id, credit.id)
  return {
    called: found?.name ?? sideOf(catalog, credit)?.name ?? null,
    checkout: found !== undefined,
    earnsOnRest:
      found !== undefined ||
      (catalog.perks?.unrewarded_credits ?? []).some(
        (u) => u.card === card.id && u.credit === credit.id,
      ),
    anyCard:
      found?.any_card === undefined || found.any_card === 'store'
        ? null
        : found.any_card,
    setup: creditSetup(catalog, card.id, credit.id),
  }
}

export type HeldPerk = { perk: StorePerk; card: PerkCard }

// A card's store perks, in the file's order.
export const cardPerks = (catalog: Catalog, cardId: string): HeldPerk[] =>
  (catalog.perks?.perks ?? []).flatMap((perk) =>
    perk.cards.filter((c) => c.card === cardId).map((card) => ({ perk, card })),
  )

// Perks at this store (or the store it's a brand of), with the cards that
// include each.
export function perksAt(
  catalog: Catalog,
  merchantId: string | null,
): StorePerk[] {
  const family = merchantFamily(catalog, merchantId)
  return (catalog.perks?.perks ?? []).filter((p) =>
    p.at.some((m) => family.includes(m)),
  )
}

// Activation still open on `date`: past its last day, earnrate can't tell
// whether the cardholder activated in time, so it says nothing.
export const perkOpen = (card: PerkCard, date: string) =>
  date <= card.activate_by

// "$10 of Uber Cash each month at Uber, Uber Eats and Postmates, spent with
// any Amex card": a credit as card pages and search_cards list it.
export function creditSummary(
  catalog: Catalog,
  card: Pick<Card, 'id'>,
  credit: Credit,
  comma = false, // before its terms, as when more follows: ", through Dec 31"
): string {
  const kind = creditKind(catalog, card, credit)
  const how = kind.anyCard
    ? `, spent with any ${NETWORK_SHORT[kind.anyCard] ?? kind.anyCard} card`
    : kind.checkout
      ? ', taken off at checkout'
      : ''
  const where = creditWhere(catalog, credit)
  return `${creditBack({ ...credit, ...kind })} ${where}${creditTermsAfter(where, credit, comma)}${how}`
}

// "DashPass at DoorDash and Caviar ($0 delivery fees and reduced service
// fees on eligible orders), only when you pay with this card: free for 12
// months from activation, or through Dec 31, 2029 if that's later; activate
// by Dec 31, 2029."
export function perkSummary(
  catalog: Catalog,
  perk: StorePerk,
  card: PerkCard,
): string {
  const length = `free for ${String(card.months)} months from activation${
    card.until === undefined
      ? ''
      : `, or through ${shortDate(card.until)} if that's later`
  }`
  return `${perk.name} at ${listed(perk.at.map((m) => merchantName(catalog, m)))} (${perk.gives})${perk.pay_with_card ? ', only when you pay with this card' : ''}: ${length}; activate by ${shortDate(card.activate_by)}.${card.note ? ` ${card.note}` : ''}`
}
