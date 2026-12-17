import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { copyFile, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { FileWalletStore } from '../src/data/file-store.ts'
import { loadCatalog } from '../src/data/load.ts'
import type { WalletStore } from '../src/data/store.ts'
import { createEarnrateServer, type WalletSaving } from '../src/mcp/server.ts'
import type { LlmSession } from '../src/merchants/fallback.ts'
import type { MissLog } from '../src/merchants/missed.ts'
import { TODAY } from './golden/fixtures.ts'
import { EXAMPLE_WALLET } from './helpers.ts'

export const catalog = await loadCatalog()

export async function walletCopy(contents?: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-mcp-'))
  const file = path.join(dir, 'wallet.yaml')
  if (contents === undefined) await copyFile(EXAMPLE_WALLET, file)
  else await writeFile(file, contents)
  return file
}

export const cleanups: (() => Promise<void>)[] = []

// Each test file runs afterEach(closeClients).
export async function closeClients() {
  for (const c of cleanups.splice(0)) await c()
}

export async function connect(
  wallet: string | WalletStore,
  llm: LlmSession | null = null,
  today = TODAY,
) {
  const store =
    typeof wallet === 'string' ? new FileWalletStore(catalog, wallet) : wallet
  return serve({ savedWallets: 'file', store }, llm, null, today)
}

export async function serve(
  saving: WalletSaving,
  llm: LlmSession | null = null,
  missed: MissLog | null = null,
  today = TODAY,
) {
  const handler = createMcpHandler(() =>
    createEarnrateServer({
      catalog,
      ...saving,
      today: () => today,
      llm,
      missed,
      version: '0.0.0-test',
    }),
  )
  const client = new Client(
    { name: 'earnrate-test', version: '0.0.0' },
    { versionNegotiation: { mode: 'auto' } },
  )
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://earnrate.test/mcp'), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    }),
  )
  cleanups.push(async () => {
    await client.close()
    await handler.close()
  })
  return client
}
