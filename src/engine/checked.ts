import type { Card } from '../schema/card.ts'
import {
  checkedEvidence,
  validPass,
  type CheckMode,
  type CheckedBy,
} from '../schema/checks.ts'
import type { Catalog } from '../schema/catalog.ts'
import { possessive, shortDate } from './text.ts'

// The day a card (or its offer) was last checked against its issuer, as every
// surface shows it: the last source-check pass on the quotes the card has now
// (checks/sources.json, Catalog.checks), when it's later than the last full
// review; otherwise that review. The npm package and the .mcpb carry the
// file as of their build; the hosted server and site as of their deploy.
export type Checked = {
  day: string
  by: CheckedBy | 'review'
  // The last full review: `last_verified`, or for an offer `offerCheckedOn`.
  reviewed: string
}

export const offerCheckedOn = (
  card: Pick<Card, 'last_verified' | 'offer_checked'>,
): string =>
  card.offer_checked !== undefined && card.offer_checked > card.last_verified
    ? card.offer_checked
    : card.last_verified

type Checkable = Pick<
  Card,
  'id' | 'evidence' | 'last_verified' | 'offer_checked'
>

// The catalog's checks, and what it adds to each card's quotes for the full
// check (perks, protections, travel sites).
export type CheckCatalog = Pick<
  Catalog,
  'checks' | 'cards' | 'perks' | 'protections' | 'travelSites'
>

function checkedFor(
  card: Checkable,
  catalog: CheckCatalog,
  mode: CheckMode,
): Checked {
  const reviewed = mode === 'offers' ? offerCheckedOn(card) : card.last_verified
  const pass = validPass(
    catalog.checks,
    mode === 'full'
      ? { id: card.id, evidence: checkedEvidence(catalog, card) }
      : card,
    mode,
  )
  return pass !== null && pass.passed > reviewed
    ? { day: pass.passed, by: pass.by, reviewed }
    : { day: reviewed, by: 'review', reviewed }
}

export const cardChecked = (card: Checkable, catalog: CheckCatalog) =>
  checkedFor(card, catalog, 'full')

export const offerChecked = (card: Checkable, catalog: CheckCatalog) =>
  checkedFor(card, catalog, 'offers')

// "Checked on American Express' pages Dec 1, 2026", "Checked by hand against
// Wells Fargo's pages Nov 20, 2026", or the review's "Checked against Chase's
// terms Nov 1, 2026". `issuer`: the issuer's name, or "the issuer".
export function checkedLine(c: Checked, issuer: string): string {
  const whose = possessive(issuer)
  const day = shortDate(c.day)
  switch (c.by) {
    case 'review':
      return `Checked against ${whose} terms ${day}`
    case 'hand':
      return `Checked by hand against ${whose} pages ${day}`
    default:
      return `Checked on ${whose} pages ${day}`
  }
}

// What's behind the tap on a card page's checked line.
export function checkedDetail(c: Checked, issuer: string): string {
  const whose = possessive(issuer)
  const review = `Full review: ${shortDate(c.reviewed)}.`
  switch (c.by) {
    case 'review':
      return `Every rate, fee and offer was read on ${whose} pages then. ${review}`
    case 'hand':
      return `Re-read by hand: every quoted term is still on ${whose} pages. ${review}`
    case 'browser':
      return `Automatic check, in a full browser: every quoted term is still on ${whose} pages. ${review}`
    default:
      return `Automatic check: every quoted term is still on ${whose} pages. ${review}`
  }
}

// An offer's date: "offer seen on Amex's page Dec 4, 2026" after a check,
// "per the issuer's page as of Nov 4, 2026" from the review.
export function offerSeenText(c: Checked, issuer: string): string {
  return c.by === 'review'
    ? `per the bank's page as of ${shortDate(c.day)}`
    : `offer seen on ${possessive(issuer)} page ${shortDate(c.day)}`
}
