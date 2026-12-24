// Best setups' answer, worked out off the page's thread: every card alone
// and in pairs, then the welcome-offer ranking, together so the two always
// describe the same spending. "A new card" asks what each card would add to
// the saved wallet instead, or to a no-fee card with none saved.
import {
  ALL_PERSONAL_CARDS,
  type CardFilters,
} from '../../../src/engine/explore.ts'
import {
  worthOffers,
  worthRuns,
  type WorthComparison,
} from '../../../src/engine/offer-worth.ts'
import {
  compareOffers,
  type OfferFilters,
  type OfferSummary,
} from '../../../src/engine/offers.ts'
import {
  nothingCounted,
  resolveSpendLines,
  simulateAdditions,
  simulateCatalog,
  spendLineFor,
  type CatalogSimulation,
  type WalletWhatIf,
} from '../../../src/engine/simulate.ts'
import {
  spendingAmounts,
  type SpendingRangeId,
} from '../../../src/engine/spending-range.ts'
import type { Catalog } from '../../../src/schema/catalog.ts'
import type { Wallet } from '../../../src/schema/wallet.ts'
import type { Row } from '../spending-rows.ts'

export type Job = {
  rows: Row[]
  typical: boolean
  // The monthly amount tapped, never with rows of the person's own.
  range?: SpendingRangeId
  options: {
    filters: CardFilters
    memberships: string[]
    valuations: Wallet['valuations']
  }
  offerFilters: OfferFilters
  today: string
  // A new card for this wallet, in place of the best cards from scratch.
  wallet?: Wallet
  // The cards held and had, for who can get each bonus only: from scratch,
  // or beside a wallet with no cards.
  history?: Wallet
  // With no cards saved: next to no card at all, not a no-fee one.
  startingOut?: boolean
}

// A new card for the wallet: every personal card it doesn't hold, by what
// it adds a year (null with no cards to add to), and over its first two
// years with its welcome offer, as worth keeping or just for the bonus.
export type Additions = { whatIf: WalletWhatIf | null; worth: WorthComparison }

export const NEW_PERSONAL_CARDS: OfferFilters = {
  kind: 'any',
  business: false,
  noAnnualFee: false,
  includeHeld: false,
}

export type Part =
  | {
      part: 'answer'
      result: CatalogSimulation | null
      offers: OfferSummary[]
      additions: Additions | null
    }
  | { part: 'done' }

export type WorkerRequest = { catalog: Catalog; job: Job }

export function steps(catalog: Catalog, job: Job): (() => Part)[] {
  const { rows, options, offerFilters, today, wallet, history } = job
  return [
    () => {
      const entered = resolveSpendLines(
        catalog,
        rows.map((r) => spendLineFor(catalog, r.what, r.monthly)),
      ).filter((l) => l.merchant.source !== 'none')
      if (entered.length === 0 || nothingCounted(catalog, entered) !== null)
        return { part: 'answer', result: null, offers: [], additions: null }
      const spending = spendingAmounts(
        catalog,
        job.typical ? { range: job.range } : { lines: entered },
      )
      const known = spending.middle.lines
      const typical = spending.kind !== 'yours'
      if (wallet) {
        const startingOut = job.startingOut === true
        const runs = worthRuns(catalog, wallet, spending, today, startingOut)
        return {
          part: 'answer',
          result: null,
          offers: [],
          additions: {
            whatIf:
              runs.against.kind === 'cards'
                ? simulateAdditions(
                    catalog,
                    wallet,
                    known,
                    {
                      filters: ALL_PERSONAL_CARDS,
                      memberships: wallet.memberships,
                      valuations: wallet.valuations,
                      start: today,
                    },
                    undefined,
                    runs.asElsewhere,
                  )
                : null,
            worth: worthOffers(catalog, wallet, offerFilters, today, spending, {
              history: history ?? null,
              startingOut,
              runs,
            }),
          },
        }
      }
      const result = simulateCatalog(catalog, known, {
        ...options,
        start: today,
      })
      const comparison = compareOffers(
        catalog,
        {
          valuations: options.valuations,
          memberships: options.memberships,
          cards: [],
        },
        offerFilters,
        today,
        { lines: known, typical },
        history ?? null,
      )
      // A card the person holds shows only what it earns: no welcome offer.
      const held = new Set(history?.cards.map((c) => c.id) ?? [])
      return {
        part: 'answer',
        result,
        offers: [...comparison.offers, ...comparison.membersOnly].filter(
          (o) => !held.has(o.cardId),
        ),
        additions: null,
      }
    },
    () => ({ part: 'done' }),
  ]
}
