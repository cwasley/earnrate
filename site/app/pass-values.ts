import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import { sheetWallet } from '../sheet/link.ts'

// The pass request carries no point values (pass-request.ts), so the pass
// counts points at earnrate's usual values. Said under the button only when
// the wallet's own values change a row of its sheet.
export const PASS_VALUES_NOTE =
  "The pass counts points at earnrate's usual values, not this sheet's, so some rows may differ."

export const passDiffers = (catalog: Catalog, wallet: Wallet, date: string) =>
  Object.keys(sheetWallet(catalog, wallet, date).valuations).length > 0
