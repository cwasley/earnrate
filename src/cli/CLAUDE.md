# CLI (`src/cli/`)

- `yarn earnrate <merchant> [amount]` runs the CLI (`src/cli/bin.ts`) against `$EARNRATE_WALLET` or `~/.earnrate/wallet.yaml`. CLI output is snapshot-tested against `wallet.example.yaml`, so a data or wording change shows up as a snapshot diff: review it, then `yarn vitest run -u`.
- Never re-serialize the wallet: it drops the user's comments. The CLI and the MCP server change a saved wallet only through a `WalletStore` (`src/data/store.ts`), except `earnrate import --apply`, which writes its totals with `writeProgress`: `FileWalletStore` (`src/data/file-store.ts`, the YAML file) or `JsonWalletStore` (JSON in a key-value backend, Node-free; the hosted server's vaults use it).
- `earnrate import` (`src/cli/import.ts`) follows `src/import/CLAUDE.md`: no PDF statements, no real statements in the repo, only cap totals and hashes written.
