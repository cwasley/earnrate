import { z } from 'zod'
import type { Card } from './card.ts'

// The quotes the Thursday offers-only run checks: what a welcome offer
// is, its first-year fee and the cards it rules out. A repeat-bonus rule
// sits in the issuer's terms, which change rarely: the weekly run has it.
export const OFFER_CHECK_RULES: ReadonlySet<string> = new Set([
  'welcome_offer',
  'not_with',
  'first_year_fee',
])

// 'offers' covers OFFER_CHECK_RULES' quotes; 'full' every quote of the card,
// with data/perks.yaml's, protections.yaml's and travel-sites.yaml's added
// (withPerkEvidence), as the Monday run reads them.
export type CheckMode = 'offers' | 'full'

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

// How the quotes were found: by the scheduled check's first read, by its
// second read in a full browser (a page that refused or couldn't be read
// the first time), or by a person re-reading the pages in Chrome
// (`yarn check-sources --hand`).
export const CHECKED_BY = ['automatic', 'browser', 'hand'] as const
export type CheckedBy = (typeof CHECKED_BY)[number]

const PassSchema = z.strictObject({
  passed: Day,
  // quotesHash of the quotes that passed: a card edited since doesn't match.
  hash: z.string().regex(/^[0-9a-f]{16}$/),
  by: z.enum(CHECKED_BY),
  // The last pass on which a stored offer showed on only some loads.
  varied: Day.optional(),
})
export type CheckPass = z.infer<typeof PassSchema>

// checks/sources.json: when each card last passed the source check. Only
// dates, card ids and hashes, never issuer text.
export const SourceStatusSchema = z.strictObject({
  version: z.literal(1),
  cards: z.record(
    z.string(),
    z.strictObject({
      offers: PassSchema.optional(),
      full: PassSchema.optional(),
    }),
  ),
})
export type SourceStatus = z.infer<typeof SourceStatusSchema>

type Quoted = Pick<Card, 'evidence'>

export const checkedQuotes = (
  card: Quoted,
  mode: CheckMode,
): Card['evidence'] =>
  mode === 'full'
    ? card.evidence
    : card.evidence.filter((e) => OFFER_CHECK_RULES.has(e.rule))

// FNV-1a, 64-bit: the engine runs in browsers and Workers, so no node:crypto.
// It only tells a changed card file from an unchanged one.
function fnv1a64(text: string): string {
  const mask = (1n << 64n) - 1n
  let hash = 0xcbf29ce484222325n
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i))
    hash = (hash * 0x100000001b3n) & mask
  }
  return hash.toString(16).padStart(16, '0')
}

// The card's quotes for a mode, in any order.
export function quotesHash(card: Quoted, mode: CheckMode): string {
  return fnv1a64(
    checkedQuotes(card, mode)
      .map((e) =>
        JSON.stringify([
          e.rule,
          e.url,
          e.quote,
          e.in_popup === true,
          e.in_collapsed === true,
        ]),
      )
      .sort()
      .join('\n'),
  )
}

// The card's last pass, or null when it never passed or its quotes changed
// after that check.
export function validPass(
  status: SourceStatus | undefined,
  card: Quoted & Pick<Card, 'id'>,
  mode: CheckMode,
): CheckPass | null {
  const pass = status?.cards[card.id]?.[mode]
  if (!pass || checkedQuotes(card, mode).length === 0) return null
  return pass.hash === quotesHash(card, mode) ? pass : null
}

export const passedOn = (
  status: SourceStatus | undefined,
  card: Quoted & Pick<Card, 'id'>,
  mode: CheckMode,
): string | null => validPass(status, card, mode)?.passed ?? null
