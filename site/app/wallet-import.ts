import { parseWalletYaml, walletYaml } from '../../src/format/wallet-yaml.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'

const holdsNothing = (wallet: Wallet) =>
  wallet.cards.length === 0 &&
  (wallet.past_cards ?? []).length === 0 &&
  wallet.memberships.length === 0 &&
  Object.keys(wallet.valuations).length === 0 &&
  (wallet.skipped_issuers ?? []).length === 0

// What an import says once it's done, and the file that puts the wallet
// it replaced back (null when that wallet held nothing).
export function importDone(
  catalog: Catalog,
  before: Wallet | null,
  yaml: string,
): { text: string; restore: string | null } {
  const after = parseWalletYaml(yaml, catalog)
  const n = typeof after === 'string' ? 0 : after.cards.length
  return {
    text: `Imported ${String(n)} card${n === 1 ? '' : 's'}.`,
    restore:
      before === null || holdsNothing(before) ? null : walletYaml(before),
  }
}
