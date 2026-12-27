import type { Card } from '../schema/card.ts'
import {
  checkedEvidence,
  checkedQuotes,
  passSets,
  validPass,
  type CheckPass,
  type CheckedBy,
} from '../schema/checks.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Issuer } from '../schema/issuer.ts'
import { possessive, shortDate } from './text.ts'

// The day a card (or its offer) was last checked against its issuer, as every
// surface shows it: the last source-check pass on the quotes the card has now
// (checks/sources.json and passes.json, Catalog.checks), when it's later than
// the last full review; otherwise that review. The npm package and the .mcpb carry the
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

// A pass's day when it's later than the review, else the review.
function checkedOn(
  reviewed: string,
  pass: Pick<CheckPass, 'passed' | 'by'> | null,
): Checked {
  return pass !== null && pass.passed > reviewed
    ? { day: pass.passed, by: pass.by, reviewed }
    : { day: reviewed, by: 'review', reviewed }
}

// Hashing a card's quotes is slow, and a ranking asks once per card. `from` is
// all a pass depends on besides the quotes: anything new there, or a new
// checks object or list of quotes, works it out again.
type KeptPass = { from: unknown[]; pass: CheckPass | null }
const fullPasses = new WeakMap<object, WeakMap<object, KeptPass>>()

function fullPass(card: Checkable, catalog: CheckCatalog): CheckPass | null {
  const { checks, cards, perks, protections, travelSites } = catalog
  const full = checks?.cards[card.id]?.full
  const earlier = checks?.earlier?.[card.id]?.full
  if (!checks || (!full && !earlier)) return null
  const listed = cards.some((c) => c.id === card.id)
  const from = [
    card.id,
    listed,
    full,
    full?.hash,
    earlier,
    perks,
    protections,
    travelSites,
  ]
  let byQuotes = fullPasses.get(checks)
  if (!byQuotes) fullPasses.set(checks, (byQuotes = new WeakMap()))
  const kept = byQuotes.get(card.evidence)
  if (kept?.from.every((v, i) => v === from[i])) return kept.pass
  const evidence = checkedEvidence(catalog, card)
  const pass = validPass(checks, { id: card.id, evidence }, 'full')
  byQuotes.set(card.evidence, { from, pass })
  return pass
}

export const cardChecked = (card: Checkable, catalog: CheckCatalog) =>
  checkedOn(card.last_verified, fullPass(card, catalog))

// The later of the offers pass and the full pass, which found every quote,
// the offer's too. A card with no offer quotes keeps its review: no check
// confirms an absence.
export function offerChecked(card: Checkable, catalog: CheckCatalog): Checked {
  if (checkedQuotes(card, 'offers').length === 0)
    return checkedOn(offerCheckedOn(card), null)
  const offers = validPass(catalog.checks, card, 'offers')
  const full = fullPass(card, catalog)
  return checkedOn(
    offerCheckedOn(card),
    full !== null && (offers === null || full.passed > offers.passed)
      ? full
      : offers,
  )
}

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
  switch (c.by) {
    case 'review':
      return `Every rate, fee and offer was read on ${whose} pages then.`
    case 'hand':
      return `Re-read by hand: every quoted term is still on ${whose} pages.`
    case 'browser':
      return `Automatic check, in a full browser: every quoted term is still on ${whose} pages.`
    default:
      return `Automatic check: every quoted term is still on ${whose} pages.`
  }
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

// Whether a page is on the issuer's own site: a label of its host is the
// issuer's name or a search word, with or without "us" (creditcards.chase.com
// is Chase's, www.barclaycardus.com Barclays'), so a store card's offer on
// nordstrom.com isn't TD Bank's, nor citizensbank.com Citi's.
function onIssuerSite(
  url: string,
  issuer: Pick<Issuer, 'name' | 'search'>,
): boolean {
  const host = /^https?:\/\/([^/:?#]+)/i.exec(url)?.[1]?.toLowerCase() ?? ''
  const words = [issuer.name, ...issuer.search]
    .map(plain)
    .filter((w) => w.length >= 3)
  return host
    .split('.')
    .slice(0, -1)
    .some((label) => words.some((w) => label === w || label === `${w}us`))
}

// An offer's date: "offer seen on Amex's page Dec 4, 2026" after a check,
// "offer seen on the card's page Dec 4, 2026" when no offer quote is on
// the issuer's site (a partner's, as for store cards), "per the
// bank's page as of Nov 4, 2026" from the review.
export function offerSeenText(
  c: Checked,
  card: Pick<Card, 'evidence'>,
  issuer: Pick<Issuer, 'name' | 'search'> | undefined,
): string {
  if (c.by === 'review') return `per the bank's page as of ${shortDate(c.day)}`
  const quotes = checkedQuotes(card, 'offers')
  const whose =
    issuer !== undefined && quotes.some((e) => onIssuerSite(e.url, issuer))
      ? possessive(issuer.name)
      : "the card's"
  return `offer seen on ${whose} page ${shortDate(c.day)}`
}

// The newest day a scheduled full run passed any card: the last weekly
// check. A hand check is a person's re-read of a few cards, not a run.
export function newestFullRun(checks: CheckCatalog['checks']): string | null {
  const ids = { ...checks?.cards, ...checks?.earlier }
  const days = Object.keys(ids)
    .flatMap((id) => passSets(checks, id, 'full'))
    .filter((p) => p.by !== 'hand')
    .map((p) => p.passed)
    .sort()
  return days.at(-1) ?? null
}

export type StaleDate = { id: string; kind: 'card' | 'offer'; day: string }

// Collin's rule (2026-12-11): no shown date may suggest a card was last
// checked before the last weekly check. Every card whose checked day, or
// offer day (cards with offer quotes), is older than that run's.
export function staleCheckedDates(catalog: CheckCatalog): {
  run: string | null
  stale: StaleDate[]
} {
  const run = newestFullRun(catalog.checks)
  if (run === null) return { run, stale: [] }
  const stale: StaleDate[] = []
  for (const card of catalog.cards) {
    const full = cardChecked(card, catalog).day
    if (full < run) stale.push({ id: card.id, kind: 'card', day: full })
    if (checkedQuotes(card, 'offers').length === 0) continue
    const offer = offerChecked(card, catalog).day
    if (offer < run) stale.push({ id: card.id, kind: 'offer', day: offer })
  }
  return { run, stale }
}
