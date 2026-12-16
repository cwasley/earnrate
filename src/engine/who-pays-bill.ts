import {
  categoryResolution,
  resolvePlace,
  splitPurchaseText,
  withCallerCategory,
} from '../merchants/resolve.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { EVERYDAY_PURCHASES, quickPickText } from './cheat-sheet.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from './explore.ts'
import { effectiveMemberships } from './memberships.ts'
import { ABROAD } from './recommend.ts'
import type { Purchase } from './types.ts'
import type { decodeWhoPays } from './who-pays-link.ts'
import { whoPaysView } from './who-pays-text.ts'
import { comparisonWallet, whoPays, type WhoPaysBill } from './who-pays.ts'

export const WHO_PAYS_QUICK = ['Dining', 'Groceries', 'Gas'].flatMap((label) =>
  EVERYDAY_PURCHASES.filter((item) => item.label === label).map(quickPickText),
)

export type WhoPaysBillRequest = {
  query: string
  whole?: boolean
  category?: string | null
  kindFrom?: 'apple' | 'picked' | 'guess' | null
  abroad?: boolean
} & Partial<Pick<Purchase, 'amount' | 'channel' | 'payment' | 'country'>>

export function whoPaysBill(
  catalog: Catalog,
  request: WhoPaysBillRequest,
  today: string,
): WhoPaysBill | null {
  const typed = request.whole
    ? { merchant: request.query.trim(), amount: null }
    : splitPurchaseText(catalog, request.query)
  if (!typed.merchant) return null
  const chosen = request.amount
  const amount =
    typeof chosen === 'number' && Number.isFinite(chosen)
      ? Math.round(chosen * 100) / 100
      : typed.amount
  const channel = request.channel ?? null
  const byName = resolvePlace(catalog, typed.merchant, channel)
  const category =
    catalog.categories.find((c) => c.id === request.category)?.id ?? null
  const asKind = withCallerCategory(byName, category, catalog)
  // Overriding an online-only category drops its inferred channel. If the
  // channel was explicit, the corrected category must also resolve with it
  // when whoPays validates the bill from the purchase text.
  const resolved =
    asKind.source === 'category' &&
    channel !== null &&
    asKind.channel !== channel
      ? categoryResolution(catalog, asKind.category, channel)
      : asKind
  return {
    purchase: {
      merchant: resolved === asKind ? typed.merchant : resolved.input,
      amount: amount !== null && amount > 0 ? amount : null,
      date: today,
      channel,
      payment: request.payment ?? null,
      country: request.country ?? (request.abroad ? ABROAD : 'US'),
    },
    merchant:
      request.kindFrom === 'guess' && asKind !== byName
        ? { ...resolved, confidence: 'low' }
        : resolved,
    travelSites: !request.whole && request.category == null,
  }
}

type LocalContext = { local?: Wallet | readonly string[] | null }

export function whoPaysEvery(
  catalog: Catalog,
  bill: WhoPaysBill,
  { local }: LocalContext,
) {
  const wallet = local ? comparisonWallet(catalog, local) : null
  const valuations = wallet?.valuations ?? {}
  return exploreCards(
    catalog,
    { ...bill.purchase, category: null },
    {
      filters: ALL_PERSONAL_CARDS,
      memberships: effectiveMemberships(
        catalog,
        wallet?.memberships ?? [],
        wallet?.cards.map((card) => card.id) ?? [],
      ),
      valuations,
      savedValues: Object.keys(valuations),
      travelSites: bill.travelSites,
    },
    bill.merchant,
  )
}

type Context = LocalContext &
  (
    | { shared: ReturnType<typeof decodeWhoPays> }
    | { other?: readonly string[]; role?: 'guest' | 'saved' }
  )

export function whoPaysAnswer(
  catalog: Catalog,
  bill: WhoPaysBill,
  context: Context,
) {
  const other =
    'shared' in context
      ? context.shared
      : { ok: true as const, ids: context.other ?? [] }
  const role = 'shared' in context ? 'guest' : (context.role ?? 'guest')
  const comparison = whoPays(
    catalog,
    bill,
    context.local ?? [],
    other.ok ? other.ids : [],
    bill.purchase.date,
  )
  const [mine, theirs] = comparison.rows
  return {
    local: mine.status,
    other: other.ok ? theirs.status : ('invalid' as const),
    linkError: other.ok ? null : other.reason,
    repairWallet: mine.status === 'invalid' && !Array.isArray(context.local),
    needsCategory: bill.merchant.source === 'none',
    view:
      mine.status === 'ranked' || theirs.status === 'ranked'
        ? whoPaysView(catalog, bill, comparison, role)
        : null,
    every:
      mine.status === 'empty' || mine.status === 'invalid'
        ? whoPaysEvery(catalog, bill, context)
        : null,
  }
}
