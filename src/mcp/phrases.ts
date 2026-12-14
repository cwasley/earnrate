import type { CheatSheet } from '../engine/cheat-sheet.ts'
import type { Exploration, ExploreEntry } from '../engine/explore.ts'
import {
  afterFeesText,
  backWords,
  capitalize,
  costsFigure,
  gainYearText,
  brandOnlyHeadline,
  rankedFigure,
  twoYearText,
} from '../engine/text.ts'
import type { Recommendation } from '../engine/types.ts'

// The last notes of a welcome-offer answer: what it doesn't judge or link to.
export const OFFER_ANSWER_NOTES = [
  "A history line can't show whether an offer is a good deal: it covers only the public offers earnrate recorded.",
  "earnrate doesn't apply for cards or link to applications: to apply, go to the bank's own site.",
]

// After saving a card history: what its dates are, and aren't, for.
export const HISTORY_DATES_NOTE =
  "A date from a bank's repeat-bonus rule is when its bonus can be earned again, not a reason to close a card."

// After a purchase answer's protections lines: earnrate's list isn't every
// card's.
export const PROTECTIONS_ON_FILE_NOTE =
  'earnrate has these protections on file for only some cards, so a card not named here may still have one.'

// The phrase beside each figure in structured content that can fall below
// zero, from the same functions the text answers use, so a client shows
// "Costs 1%" rather than printing -1 itself.

const withReturnText = <
  T extends { effectiveReturnPct: number; brandOnly?: { short: string } },
>(
  r: T,
) => ({
  ...r,
  returnText: rankedFigure(r.effectiveReturnPct, r.brandOnly),
})

export const recommendationPhrases = <R extends Recommendation>(rec: R) => ({
  ...rec,
  decision: rec.decision && {
    ...rec.decision,
    returnText: capitalize(
      brandOnlyHeadline(
        rec.decision.effectiveReturnPct,
        rec.ranked.find((r) => r.cardId === rec.decision?.cardId)?.brandOnly,
      ) ?? backWords(rec.decision.effectiveReturnPct),
    ),
  },
  ranked: rec.ranked.map(withReturnText),
})

const entryPhrases = (e: ExploreEntry) => ({
  ...withReturnText(e),
  withMembership: e.withMembership.map(withReturnText),
})

export const explorationPhrases = <E extends Exploration>(e: E) => ({
  ...e,
  ranked: e.ranked.map(entryPhrases),
  membersOnly: e.membersOnly.map(entryPhrases),
})

export const sheetPhrases = (sheet: CheatSheet) => ({
  ...sheet,
  rows: sheet.rows.map((r) => ({
    ...r,
    returnText:
      r.effectiveReturnPct === null
        ? null
        : rankedFigure(r.effectiveReturnPct, r.brandOnly),
  })),
})

export const withNetText = <S extends { net: number }>(s: S) => ({
  ...s,
  netText: costsFigure(s.net),
})

// The wallet's own line says what it nets only when it pays a fee.
export const walletNetText = <S extends { net: number; annualFees: number }>(
  s: S,
) => ({
  ...s,
  netText:
    s.annualFees > 0 ? capitalize(afterFeesText(s.net)) : costsFigure(s.net),
})

export const withGainText = <A extends { gain: number }>(a: A) => ({
  ...a,
  gainText: gainYearText(a.gain),
})

export const planYearText = (
  plan: {
    yearOne: number
    yearTwo: number
    twoYears: number
  },
  annualFee: number | null,
) => capitalize(twoYearText(plan, annualFee))
