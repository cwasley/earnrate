import {
  WHO_PAYS_QUICK,
  whoPaysAnswer,
} from '../../src/engine/who-pays-bill.ts'
import type { WhoPaysBill } from '../../src/engine/who-pays.ts'
import type { Channel } from '../../src/engine/types.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import type { PaymentMethod } from '../../src/schema/card.ts'

export type PhonePurchaseRequest = {
  query: string
  kind?: string | null
  payment?: PaymentMethod | null
  abroad?: boolean
  today?: string
  // A place's name as Apple Maps gives it ("Pier 39"), never read for an
  // amount.
  whole?: boolean
  // Paid at the counter (`paidChannel`); a Maps place (`whole`) is, unless
  // this says otherwise.
  counter?: boolean
  // Where `kind` came from, for a place Card for here found.
  kindFrom?: 'apple' | 'picked' | 'guess' | null
  appleKind?: string | null
  // The amount chip's: in place of one typed with the store; 0 for none.
  amount?: number | null
  channel?: Channel | null
  country?: string | null
}

export type PhoneWhoPaysRequest = PhonePurchaseRequest & {
  wallet?: Wallet | null
  localCards?: readonly string[] | null
  otherCards?: readonly string[]
  role?: 'guest' | 'saved'
  // The partner's or friend's name, shown in this answer only.
  name?: string | null
  all?: boolean
}

export function whoPaysQuick() {
  return WHO_PAYS_QUICK
}

export function comparePhonePurchase(
  catalog: Catalog,
  request: PhoneWhoPaysRequest,
  bill: WhoPaysBill,
) {
  const {
    local,
    other,
    outcome,
    repairWallet,
    needsCategory,
    view,
    every,
    picks,
  } = whoPaysAnswer(catalog, bill, {
    local: request.localCards ?? request.wallet ?? null,
    other: request.otherCards ?? [],
    role: request.role ?? 'guest',
    name: request.name ?? null,
  })
  return {
    local,
    other,
    outcome,
    repairWallet,
    needsCategory,
    view,
    picks,
    every,
    error: local === 'invalid-bill' ? ('invalid-bill' as const) : null,
  }
}
