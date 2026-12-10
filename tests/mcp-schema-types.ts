// Checked by `yarn typecheck`, not run: each MCP output schema must accept
// the engine type its tool returns, and name every key of it, at any depth.
// The SDK strips a key the schema leaves out without an error, so a new
// engine field would otherwise vanish from structured results unnoticed.
import type { z } from 'zod'
import type { CardDetails } from '../src/engine/card-details.ts'
import type { CheatSheet } from '../src/engine/cheat-sheet.ts'
import type { Exploration } from '../src/engine/explore.ts'
import type { OfferComparison } from '../src/engine/offers.ts'
import type { BookedPurchase } from '../src/engine/record.ts'
import type { CardSearch, SetupNote } from '../src/engine/setup.ts'
import type {
  Addition,
  CatalogSimulation,
  LineResult,
  WalletWhatIf,
} from '../src/engine/simulate.ts'
import type { MerchantResolution, Recommendation } from '../src/engine/types.ts'
import type { WalletSummary } from '../src/engine/wallet-summary.ts'
import type {
  CardSearchSchema,
  CheatSheetSchema,
  ExplorationSchema,
  MerchantResolutionSchema,
  OfferComparisonSchema,
  PurchaseAnswerSchema,
  RecordResultSchema,
  SpendingSimulationSchema,
  WalletChangeSchema,
  WalletSummarySchema,
} from '../src/mcp/schemas.ts'

type Keys<U> = U extends unknown ? keyof U : never
type At<U, K> = U extends unknown ? (K extends keyof U ? U[K] : never) : never

// The paths of keys in T that U doesn't have, or never.
type Missing<T, U, P extends string = ''> = T extends readonly (infer E)[]
  ? Missing<E, U extends readonly (infer F)[] ? F : never, `${P}[]`>
  : T extends object
    ? {
        [K in keyof T & string]-?: K extends Keys<U>
          ? Missing<NonNullable<T[K]>, NonNullable<At<U, K>>, `${P}.${K}`>
          : `${P}.${K}`
      }[keyof T & string]
    : never

// Results go out as JSON, so an engine type's readonly arrays still fit.
type Loose<T> = T extends object ? { readonly [K in keyof T]: Loose<T[K]> } : T

// Fails to compile, naming the missing paths, unless S accepts T and names
// every key of it. T may be part of a result: S's other keys aren't checked.
type Mirrors<T, S extends z.ZodType> = [T] extends [
  Loose<
    z.output<S> extends readonly unknown[]
      ? z.output<S>
      : Pick<z.output<S>, keyof T & keyof z.output<S>>
  >,
]
  ? [Missing<T, z.output<S>>] extends [never]
    ? true
    : Missing<T, z.output<S>>
  : 'not assignable'

type Shape<S extends z.ZodObject> = S['shape']

// A line's `parts` are there only when asked for, and no tool asks.
type Answered<T extends { lines: LineResult[] }> = Omit<T, 'lines'> & {
  lines: Omit<LineResult, 'parts'>[]
}

export const checks: {
  resolve_merchant: Mirrors<MerchantResolution, typeof MerchantResolutionSchema>
  best_cards_for: Mirrors<Exploration, typeof ExplorationSchema>
  cheat_sheet: Mirrors<CheatSheet, typeof CheatSheetSchema>
  best_card_for_purchase: Mirrors<
    Recommendation & { allCards: Exploration | null },
    typeof PurchaseAnswerSchema
  >
  list_wallet: Mirrors<WalletSummary, typeof WalletSummarySchema>
  compare_welcome_offers: Mirrors<
    Omit<OfferComparison, 'membersOnly'>,
    typeof OfferComparisonSchema
  >
  simulate_spending_singles: Mirrors<
    Answered<CatalogSimulation['singles'][number]>[],
    Shape<typeof SpendingSimulationSchema>['singles']
  >
  simulate_spending_pairs: Mirrors<
    Answered<CatalogSimulation['pairs'][number]>[],
    Shape<typeof SpendingSimulationSchema>['pairs']
  >
  simulate_spending_current: Mirrors<
    Answered<WalletWhatIf['current']>,
    Shape<typeof SpendingSimulationSchema>['current']
  >
  simulate_spending_additions: Mirrors<
    Omit<Addition, 'simulation'>[],
    Shape<typeof SpendingSimulationSchema>['additions']
  >
  search_cards: Mirrors<
    Omit<CardSearch, 'cards'> & {
      cards: (CardSearch['cards'][number] & Omit<CardDetails, 'pointValue'>)[]
      detailed: boolean
    },
    typeof CardSearchSchema
  >
  record_purchase: Mirrors<
    Pick<BookedPurchase, 'milestones' | 'credits'> & {
      booking: BookedPurchase['cap']
      bonus: BookedPurchase['bonus']
      credit: BookedPurchase['credit']
    },
    typeof RecordResultSchema
  >
  wallet_change: Mirrors<{ notes: SetupNote[] }, typeof WalletChangeSchema>
} = {
  resolve_merchant: true,
  best_cards_for: true,
  cheat_sheet: true,
  best_card_for_purchase: true,
  list_wallet: true,
  compare_welcome_offers: true,
  simulate_spending_singles: true,
  simulate_spending_pairs: true,
  simulate_spending_current: true,
  simulate_spending_additions: true,
  search_cards: true,
  record_purchase: true,
  wallet_change: true,
}
