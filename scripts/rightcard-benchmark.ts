// node scripts/rightcard-benchmark.ts --rightcard <dir>: the comparison in
// docs/benchmark.md. Runs the golden cases RightCard can express through its
// best_card tool and earnrate's recommend(), and counts the merchants in
// docs/benchmark-merchants.txt that each directory matches. Prints Markdown;
// the verdicts in the doc are written by hand from it.
//
// RightCard's side needs rightcard-mcp installed outside this repo
// (`npm install rightcard-mcp@latest` in an empty directory) and network
// access to its public catalog, which it reads when it starts. The script
// talks to it over stdio with plain JSON-RPC, so earnrate gains no dependency.
// Without --rightcard, only earnrate's columns are filled.
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { loadCatalog } from '../src/data/load.ts'
import { recommend } from '../src/engine/recommend.ts'
import type { Purchase, Recommendation } from '../src/engine/types.ts'
import { resolveMerchant } from '../src/merchants/resolve.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import { packageVersion } from '../src/version.ts'
import {
  TODAY,
  baseWallet,
  purchase,
  updateCard,
  withProfile,
} from '../tests/golden/fixtures.ts'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const VERSION = await packageVersion()
const REQUEST_TIMEOUT_MS = Number(process.env.RIGHTCARD_TIMEOUT_MS) || 30_000

// RightCard's ids for the golden wallet (tests/golden/fixtures.ts), checked by
// hand against its search_cards. The other cards are found with its
// search_cards by these words, and the report lists what each matched.
const RIGHTCARD_IDS: Record<string, string> = {
  'amex-gold': 'amex_gold',
  'amex-blue-cash-preferred': 'amex_blue_cash_preferred',
  'amex-platinum': 'amex_platinum',
  'chase-sapphire-preferred': 'chase_sapphire_preferred',
  'chase-freedom-unlimited': 'chase_freedom_unlimited',
  'chase-prime-visa': 'amazon_prime_visa',
  'usbank-cash-plus': 'usbank_cash_plus',
  'citi-my-best-buy-visa': 'citi_my_best_buy_visa_card',
  'sofi-unlimited-2': 'sofi_credit_card',
  'chase-freedom-flex': 'chase_freedom_flex',
}
const RIGHTCARD_SEARCH: Record<string, string> = {
  'amex-hilton-honors-surpass': 'Hilton Surpass',
  'discover-it-cash-back': 'Discover it Cash Back',
  'citi-strata': 'Citi Strata',
}

type Case = {
  id: string
  label: string
  purchase: Purchase
  wallet: Wallet
  // RightCard's best_card input beyond wallet, merchant and valuation. null
  // when the case needs state it has no input for.
  rightcard: { on: string } | null
}

const flex =
  (activated: string[]) =>
  (w: Wallet): Wallet => ({
    ...w,
    cards: [...w.cards, { id: 'chase-freedom-flex', cap_usage: {}, activated }],
  })
const only = (cards: object[]): Wallet => WalletSchema.parse({ cards })
const base = baseWallet()
const on = (date = TODAY) => ({ on: date })

const CASES: Case[] = [
  {
    id: '1',
    label: 'Whole Foods',
    purchase: purchase('Whole Foods', { channel: 'in_store' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '2',
    label: 'Whole Foods, BCP cap used up',
    purchase: purchase('Whole Foods', { channel: 'in_store' }),
    wallet: updateCard(base, 'amex-blue-cash-preferred', (c) => ({
      ...c,
      cap_usage: { 'us-supermarkets': { period: '2026', spent: 6000 } },
    })),
    rightcard: null,
  },
  {
    id: '3',
    label: 'Amazon.com without Prime',
    purchase: purchase('Amazon.com', { channel: 'online' }),
    wallet: { ...base, memberships: [] },
    rightcard: on(),
  },
  {
    id: '4',
    label: 'Costco, in-store',
    purchase: purchase('Costco'),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '5',
    label: 'Walmart',
    purchase: purchase('Walmart', { channel: 'in_store' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '5',
    label: 'Target',
    purchase: purchase('Target', { channel: 'in_store' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '6',
    label: 'Restaurant (Chipotle)',
    purchase: purchase('Chipotle', { channel: 'in_store' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '7',
    label: 'Gas (Shell)',
    purchase: purchase('Shell', { channel: 'in_store' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '8',
    label: 'Netflix',
    purchase: purchase('Netflix', { channel: 'online' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '9',
    label: 'Comcast',
    purchase: purchase('Comcast', { channel: 'online' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '9',
    label: 'Xfinity',
    purchase: purchase('Xfinity', { channel: 'online' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '10',
    label: 'Unknown local business',
    purchase: purchase("Joe's Hardware Santa Monica", { channel: 'in_store' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '11',
    label: 'Stadium',
    purchase: purchase('Dodger Stadium', { channel: 'in_store' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '11',
    label: 'Hotel restaurant',
    purchase: purchase('Bellagio buffet', { channel: 'in_store' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '12',
    label: 'Airline site (Delta.com)',
    purchase: purchase('delta.com', { channel: 'online' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '12',
    label: 'Airline site (United)',
    purchase: purchase('United', { channel: 'online' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '13',
    label: '$100 at Whole Foods, $5,950 of BCP cap used',
    purchase: purchase('Whole Foods', { amount: 100, channel: 'in_store' }),
    wallet: updateCard(base, 'amex-blue-cash-preferred', (c) => ({
      ...c,
      cap_usage: { 'us-supermarkets': { period: '2026', spent: 5950 } },
    })),
    rightcard: null,
  },
  {
    id: 'x',
    label: 'Best Buy',
    purchase: purchase('Best Buy', { channel: 'in_store' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '18a',
    label: 'Etsy, Sapphire Preferred held',
    purchase: purchase('Etsy', { channel: 'online' }),
    wallet: base,
    rightcard: on(),
  },
  {
    id: '18b',
    label: 'Etsy, without Sapphire Preferred',
    purchase: purchase('Etsy', { channel: 'online' }),
    wallet: {
      ...base,
      cards: base.cards.filter((c) => c.id !== 'chase-sapphire-preferred'),
    },
    rightcard: on(),
  },
  {
    id: '19a',
    label: 'Kroger in 2027-Q2, no Freedom Flex categories on file',
    purchase: purchase('Kroger', { channel: 'in_store', date: '2027-04-10' }),
    wallet: flex(['q1-2027-grocery', 'q1-2027-streaming'])(base),
    rightcard: on('2027-04-10'),
  },
  {
    id: '19b',
    label: 'Kroger in 2027-Q1, Freedom Flex activated',
    purchase: purchase('Kroger', { channel: 'in_store', date: '2027-02-10' }),
    wallet: flex(['q1-2027-grocery', 'q1-2027-streaming'])(base),
    rightcard: on('2027-02-10'),
  },
  {
    id: '21b',
    label: 'Kroger, Freedom Flex activated',
    purchase: purchase('Kroger', { channel: 'in_store' }),
    wallet: flex(['q4-2026-grocery'])(base),
    rightcard: on(),
  },
  {
    id: '21c',
    label: 'Walmart, Freedom Flex activated',
    purchase: purchase('Walmart', { channel: 'in_store' }),
    wallet: flex(['q4-2026-grocery'])(base),
    rightcard: on(),
  },
  {
    id: '21d',
    label: 'Kroger on Dec 31, Freedom Flex activated',
    purchase: purchase('Kroger', { channel: 'in_store', date: '2026-12-31' }),
    wallet: flex(['q4-2026-grocery'])(base),
    rightcard: on('2026-12-31'),
  },
  {
    id: '26a',
    label: 'Hilton, Hilton Surpass and Gold',
    purchase: purchase('Hilton', { amount: 200, channel: 'in_store' }),
    wallet: only([{ id: 'amex-hilton-honors-surpass' }, { id: 'amex-gold' }]),
    rightcard: on(),
  },
  {
    id: '26d',
    label: 'Chipotle, Discover it activated for Q4',
    purchase: purchase('Chipotle', { channel: 'in_store' }),
    wallet: only([
      { id: 'discover-it-cash-back', activated: ['q4-2026-restaurants'] },
    ]),
    rightcard: on(),
  },
  {
    id: '27d',
    label: 'Netflix, Citi Strata on its default pick',
    purchase: purchase('Netflix', { amount: 20, channel: 'online' }),
    wallet: only([{ id: 'citi-strata' }]),
    rightcard: on(),
  },
  {
    id: '45h',
    label: 'DoorDash, Gold and Sapphire Preferred',
    purchase: purchase('DoorDash', { amount: 40, date: '2026-12-02' }),
    wallet: only([{ id: 'amex-gold' }, { id: 'chase-sapphire-preferred' }]),
    rightcard: on('2026-12-02'),
  },
]

type RightCardAnswer = {
  isError?: boolean | undefined
  text?: string
  card_id?: string
  card_name?: string
  value_per_dollar_cents?: number
  caveats?: string[]
  found?: boolean
  match?: { name: string }
  results?: { id: string; name: string; verify_status: string }[]
  [key: string]: unknown
}

// Just enough of MCP over stdio: newline-delimited JSON-RPC.
function startRightCard(dir: string) {
  const bin = path.join(dir, 'node_modules/rightcard-mcp/dist/stdio.js')
  const child = spawn(process.execPath, [bin], {
    cwd: dir,
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  let buffer = ''
  let next = 0
  let failure: Error | null = null
  const waiting = new Map<
    number,
    {
      resolve: (message: Record<string, unknown>) => void
      reject: (error: Error) => void
      timer: NodeJS.Timeout
    }
  >()
  const failAll = (error: Error) => {
    failure ??= error
    for (const pending of waiting.values()) {
      clearTimeout(pending.timer)
      pending.reject(failure)
    }
    waiting.clear()
  }
  child.on('error', (error) => {
    failAll(new Error(`rightcard-mcp couldn't run: ${error.message}`))
  })
  child.on('exit', (code, signal) => {
    failAll(
      new Error(
        `rightcard-mcp exited (${signal ? `signal ${signal}` : `code ${String(code)}`})`,
      ),
    )
  })
  // A write to a child that has gone fails with EPIPE; the exit handler or
  // the request's time limit reports it instead.
  child.stdin.on('error', () => {})
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk
    for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
      const line = buffer.slice(0, i).trim()
      buffer = buffer.slice(i + 1)
      if (!line) continue
      let message: unknown
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      if (typeof message !== 'object' || message === null) continue
      const id = (message as { id?: unknown }).id as number
      const pending = waiting.get(id)
      if (pending) {
        waiting.delete(id)
        clearTimeout(pending.timer)
        pending.resolve(message as Record<string, unknown>)
      }
    }
  })
  const send = (message: object) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  const request = (method: string, params: object) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      if (failure) {
        reject(failure)
        return
      }
      const id = ++next
      const timer = setTimeout(() => {
        waiting.delete(id)
        reject(
          new Error(
            `rightcard-mcp didn't answer ${method} within ${String(REQUEST_TIMEOUT_MS)} ms`,
          ),
        )
      }, REQUEST_TIMEOUT_MS)
      waiting.set(id, { resolve, reject, timer })
      send({ id, method, params })
    })
  return {
    async init() {
      await request('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'earnrate-benchmark', version: VERSION },
      })
      send({ method: 'notifications/initialized' })
    },
    async call(name: string, args: object): Promise<RightCardAnswer> {
      const reply = await request('tools/call', { name, arguments: args })
      const error = reply.error as { message: string } | undefined
      if (error) return { isError: true, text: error.message }
      const result = reply.result as {
        isError?: boolean
        content?: { text?: string }[]
      }
      const text = (result.content ?? []).map((c) => c.text ?? '').join('\n')
      try {
        return { isError: result.isError, ...(JSON.parse(text) as object) }
      } catch {
        return { isError: result.isError, text }
      }
    },
    close: () => child.kill(),
  }
}

type RightCard = ReturnType<typeof startRightCard>

const pct = (n: number) => `${String(Number(n.toFixed(2)))}%`

function earnrateCell(catalog: Catalog, c: Case): string {
  return (['flat', 'pointsHeavy'] as const)
    .map((profile) => {
      const rec: Recommendation = recommend(
        catalog,
        withProfile(c.wallet, profile),
        c.purchase,
      )
      const top = rec.ranked[0]
      return top
        ? `${top.checkoutLabel ?? top.cardName} ${pct(top.effectiveReturnPct)}`
        : 'no answer'
    })
    .join(' / ')
}

async function rightcardIds(
  rc: RightCard,
  wallet: Wallet,
  found: Map<string, string>,
): Promise<string[]> {
  const ids: string[] = []
  for (const card of wallet.cards) {
    let id = RIGHTCARD_IDS[card.id] ?? found.get(card.id)?.split(' ')[0]
    if (!id) {
      const query = RIGHTCARD_SEARCH[card.id]
      if (!query) throw new Error(`No RightCard search words for ${card.id}`)
      const hit = (await rc.call('search_cards', { query, limit: 1 }))
        .results?.[0]
      if (!hit) throw new Error(`RightCard has no card for "${query}"`)
      id = hit.id
      found.set(card.id, `${hit.id} (${hit.name}, ${hit.verify_status})`)
    }
    ids.push(id)
  }
  return ids
}

async function rightcardCell(
  rc: RightCard,
  c: Case,
  found: Map<string, string>,
): Promise<string> {
  if (!c.rightcard) return "Can't be expressed"
  const wallet = await rightcardIds(rc, c.wallet, found)
  const answers: string[] = []
  for (const valuation of ['cash', 'points']) {
    const a = await rc.call('best_card', {
      wallet,
      merchant: c.purchase.merchant,
      valuation,
      ...c.rightcard,
    })
    answers.push(
      a.isError || a.value_per_dollar_cents == null
        ? `error: ${a.text ?? 'no answer'}`
        : `${a.card_name ?? 'unnamed'} ${pct(a.value_per_dollar_cents)}`,
    )
  }
  return answers.join(' / ')
}

async function merchantNames(): Promise<string[]> {
  const text = await readFile(
    path.join(ROOT, 'docs/benchmark-merchants.txt'),
    'utf8',
  )
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.slice(l.indexOf('|') + 1))
}

async function main() {
  const { values } = parseArgs({
    options: { rightcard: { type: 'string' } },
  })
  const catalog = await loadCatalog()
  const dataVersion = (
    await readFile(path.join(ROOT, 'data/VERSION'), 'utf8')
  ).trim()

  let rc: RightCard | null = null
  let rcVersion = 'not run'
  if (values.rightcard) {
    const pkg = JSON.parse(
      await readFile(
        path.join(values.rightcard, 'node_modules/rightcard-mcp/package.json'),
        'utf8',
      ),
    ) as { version: string }
    rcVersion = `rightcard-mcp@${pkg.version}`
    rc = startRightCard(values.rightcard)
  }
  try {
    console.log(await report(catalog, dataVersion, rc, rcVersion))
  } finally {
    rc?.close()
  }
}

async function report(
  catalog: Catalog,
  dataVersion: string,
  rc: RightCard | null,
  rcVersion: string,
): Promise<string> {
  if (rc) {
    await rc.init()
    // It reads its catalog on the first call; stop here if it can't.
    const probe = await rc.call('card', { id: 'amex_gold' })
    if (probe.isError) {
      throw new Error(
        `RightCard couldn't load its catalog: ${probe.text ?? 'no reason given'}`,
      )
    }
  }

  const out: string[] = []
  out.push(
    `earnrate ${VERSION}, data ${dataVersion}; RightCard ${rcVersion}.`,
    '',
    '| # | Case | RightCard (cash / points) | earnrate (flat / points-heavy) |',
    '| --- | --- | --- | --- |',
  )
  const found = new Map<string, string>()
  for (const c of CASES) {
    const right = rc ? await rightcardCell(rc, c, found) : 'not run'
    out.push(
      `| ${c.id} | ${c.label} | ${right} | ${earnrateCell(catalog, c)} |`,
    )
  }
  if (found.size) {
    out.push('', 'RightCard cards found by search:')
    for (const [ours, theirs] of found) out.push(`- ${ours}: ${theirs}`)
  }

  const names = await merchantNames()
  const earnrateMissed = names.filter(
    (n) => resolveMerchant(catalog, n, null).merchantId === null,
  )
  out.push(
    '',
    `Merchants: ${String(names.length)}. earnrate matched ${String(names.length - earnrateMissed.length)}; missed: ${earnrateMissed.join(', ') || 'none'}.`,
  )
  if (rc) {
    const rcMissed: string[] = []
    for (const n of names) {
      const a = await rc.call('lookup_merchant', { name: n })
      if (a.isError)
        throw new Error(`lookup_merchant ${n}: ${a.text ?? 'no reason given'}`)
      if (!a.found) rcMissed.push(n)
    }
    out.push(
      `RightCard matched ${String(names.length - rcMissed.length)}; missed: ${rcMissed.join(', ') || 'none'}.`,
      `Missed by both: ${rcMissed.filter((n) => earnrateMissed.includes(n)).join(', ') || 'none'}.`,
    )
  }
  return out.join('\n')
}

try {
  await main()
} catch (error) {
  console.error(
    `rightcard-benchmark: ${error instanceof Error ? error.message : String(error)}`,
  )
  process.exitCode = 1
}
