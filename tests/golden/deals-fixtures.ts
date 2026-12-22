// Every store, amount and date here is made up, except where a test needs a
// store earnrate knows.
import type { DealsFile } from '../../src/engine/deals.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { mergeDeals, NO_DEALS } from '../../src/engine/deals.ts'

export const TODAY = '2026-12-21' // a Monday

export const CHASE = 'chase-freedom-unlimited'
export const AMEX = 'amex-blue-cash-everyday'
export const USBANK = 'usbank-cash-plus'

export const WALLET = {
  version: 1,
  valuations: {},
  memberships: [],
  cards: [{ id: CHASE }, { id: AMEX }, { id: USBANK }],
}

export type SharedDeal = {
  store: string
  amount: string
  terms: string | null
  ends: string | null
  added: boolean | null
  channel: 'online' | 'in_store' | null
}

export const deal = (
  store: string,
  amount: string,
  more: Partial<SharedDeal> = {},
): SharedDeal => ({
  store,
  amount,
  terms: null,
  ends: null,
  added: false,
  channel: null,
  ...more,
})

export type Share = {
  format: number
  bank: string
  page: string
  status: string
  pageSays: number | null
  deals: unknown[]
}

export const share = (
  bank: 'chase' | 'usbank' | 'amex',
  deals: unknown[],
  more: Partial<Share> = {},
): Share => ({
  format: 1,
  bank,
  page: 'offers',
  status: 'full',
  pageSays: null,
  deals,
  ...more,
})

const BANK_OF: Record<string, 'chase' | 'usbank' | 'amex'> = {
  [CHASE]: 'chase',
  [AMEX]: 'amex',
  [USBANK]: 'usbank',
}

export function merged(
  file: DealsFile,
  shared: Share,
  cardId: string,
  today = TODAY,
): DealsFile {
  const result = mergeDeals(file, shared, { cardId, readOn: today, today })
  if (!result.ok) throw new Error(`Not merged: ${result.reason}`)
  return result.deals
}

// A file with these deals on these cards, all seen on one day.
export const saved = (
  byCard: Record<string, SharedDeal[]>,
  seen = TODAY,
): DealsFile =>
  Object.entries(byCard).reduce(
    (file, [cardId, deals]) =>
      merged(file, share(BANK_OF[cardId] ?? 'chase', deals), cardId, seen),
    NO_DEALS,
  )

const EVERY_KIND: Partial<SharedDeal>[] = [
  { amount: 'Spend $1, earn $1 back', added: true },
  { amount: 'Spend $1, earn 100% back, up to $500', added: true },
  { amount: '50% back', added: false },
  { amount: '5X points', added: null },
]

// Deals good enough to lead, and one of each other kind, at one store on
// every card of the three banks in a wallet.
export const dealsFor = (
  catalog: Catalog,
  wallet: { cards: { id: string }[] },
  store: string,
  today: string,
): DealsFile =>
  wallet.cards.reduce((file, { id }) => {
    const bank = catalog.cards.find((c) => c.id === id)?.issuer
    return bank === 'chase' || bank === 'amex' || bank === 'usbank'
      ? merged(
          file,
          share(
            bank,
            EVERY_KIND.map((o) => deal(store, '1% back', o)),
          ),
          id,
          today,
        )
      : file
  }, NO_DEALS)
