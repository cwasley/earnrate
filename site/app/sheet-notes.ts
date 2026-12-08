import { setupNotes } from '../../src/engine/setup.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'

// Keep to the engine's wording: the Apple Wallet pass shows the same lines.
export function sheetMembershipNotes(
  catalog: Catalog,
  wallet: Wallet,
  date: string,
): string[] {
  return [
    ...new Set(
      wallet.cards.flatMap((held) =>
        setupNotes(catalog, wallet, held, date)
          .filter((n) => n.kind === 'membership')
          .map((n) => n.text),
      ),
    ),
  ]
}
