import { afterEach, beforeAll, describe, expect, test } from 'vitest'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { run } from '../src/cli/run.ts'
import { loadCatalog } from '../src/data/load.ts'
import { feeWorthAnswer, feeWorthKit } from '../src/engine/fee-worth.ts'
import {
  keepOrReplace,
  keepOrReplaceText,
} from '../src/engine/keep-or-replace.ts'
import { typicalSpendLines } from '../src/engine/simulate.ts'
import {
  cardShares,
  walletReport,
  walletReportText,
} from '../src/engine/wallet-report.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { feeFigure, shareFigures } from '../site/rate/fee-figures.ts'
import { ratePictureText, rateHeadline } from '../site/rate/picture-text.ts'
import { closeClients, connect, walletCopy } from './mcp-helpers.ts'
import {
  scan,
  sweptCards,
  SWEEP_TIMEOUT,
  unexplained,
  unused,
  type Allowed,
  type Finding,
} from './no-minus-helpers.ts'

const TODAY = '2026-12-06'

const ALLOWED: Allowed[] = []

let catalog: Catalog
const found: Finding[] = []
const alone = (id: string) => WalletSchema.parse({ cards: [{ id }] })

beforeAll(async () => {
  catalog = await loadCatalog()
})
afterEach(closeClients)

const check = (from: number) => {
  expect(unexplained(found.slice(from), ALLOWED)).toEqual([])
}

const listed = (await loadCatalog()).cards
// Each simulation ranks every card beside the wallet, so it runs for no
// wallet and for the cards whose fee is likeliest to outweigh them.
const simulated = new Set([
  '',
  ...listed.filter((c) => (c.annual_fee ?? 0) >= 395).map((c) => c.id),
])
// A card with no annual fee can't net below zero on its own.
const feeCards = sweptCards(listed)
  .filter((c) => (c.annual_fee ?? 0) > 0)
  .map((c) => c.id)

const text = (r: unknown) =>
  (r as { content: { type: string; text?: string }[] }).content
    .map((c) => c.text ?? '')
    .join('\n')

describe('no wallet answer shows a negative figure', () => {
  test(
    'the MCP wallet, simulation, cheat sheet and offer tools, with every card saved alone and with none',
    async () => {
      const from = found.length
      for (const id of ['', ...sweptCards(catalog.cards).map((c) => c.id)]) {
        const client = await connect(
          await walletCopy(
            id === '' ? 'cards: []\n' : `cards:\n  - id: ${id}\n`,
          ),
        )
        const calls: [string, Record<string, unknown>][] = [
          ['list_wallet', {}],
          ['cheat_sheet', {}],
          ['compare_welcome_offers', { includeHeld: true }],
        ]
        if (simulated.has(id))
          calls.push([
            'simulate_spending',
            id === '' ? {} : { cards: [{ cardId: id }] },
          ])
        for (const [name, args] of calls) {
          const r = await client.callTool({ name, arguments: args })
          expect(r.isError, `${name} ${id}: ${text(r)}`).toBeFalsy()
          scan(`${name} ${id}`, text(r), found)
          scan(`${name} ${id}`, r.structuredContent, found)
        }
        await closeClients()
      }
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  test(
    "the CLI's simulate, offers, todo and card list, with every card saved alone and with none",
    async () => {
      const from = found.length
      for (const id of ['', ...sweptCards(catalog.cards).map((c) => c.id)]) {
        const wallet = await walletCopy(
          id === '' ? 'cards: []\n' : `cards:\n  - id: ${id}\n`,
        )
        const runs = [
          ['offers', '--all', '--held'],
          ['todo'],
          ['cards'],
          ...(simulated.has(id)
            ? [['simulate', '--all', ...(id === '' ? [] : ['--cards', id])]]
            : []),
        ]
        for (const argv of runs) {
          let out = ''
          await run(argv, {
            env: { EARNRATE_MISSED_MERCHANTS: 'off', [WALLET_ENV_VAR]: wallet },
            today: TODAY,
            stdout: (t) => (out += t),
            stderr: (t) => (out += t),
          })
          scan(`earnrate ${argv.join(' ')} (${id})`, out, found)
        }
      }
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  test(
    'simulate --all at tiny spending, where fee cards and pairs lose money',
    async () => {
      const from = found.length
      for (const id of ['', 'amex-gold', 'amex-platinum']) {
        const wallet = await walletCopy(
          id === '' ? 'cards: []\n' : `cards:\n  - id: ${id}\n`,
        )
        for (const argv of [
          ['simulate', 'dining=10', '--all'],
          ...(id === ''
            ? []
            : [
                [
                  'simulate',
                  'dining=10',
                  'groceries=5',
                  '--all',
                  '--cards',
                  id,
                ],
              ]),
        ]) {
          let out = ''
          await run(argv, {
            env: { EARNRATE_MISSED_MERCHANTS: 'off', [WALLET_ENV_VAR]: wallet },
            today: TODAY,
            stdout: (t) => (out += t),
            stderr: (t) => (out += t),
          })
          expect(out).toMatch(/a year/)
          scan(`earnrate ${argv.join(' ')} (${id})`, out, found)
        }
      }
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  // One test per card: each card's fee worth and report take a few hundred
  // milliseconds, too slow to sweep in one test on a CI runner.
  test.for(feeCards)('keep or replace and fee worth, for %s', (id) => {
    const from = found.length
    const card = catalog.cards.find((c) => c.id === id)
    expect(card).toBeDefined()
    if (!card) return
    const k = keepOrReplace(catalog, alone(id), id, TODAY)
    if (k !== null) {
      scan(`keep ${id}`, keepOrReplaceText(catalog, k), found)
      scan(`keep ${id}`, k, found)
    }
    const w = feeWorthKit(catalog, TODAY).feeWorth(card)
    if (w !== null)
      scan(`fee worth ${id}`, feeWorthAnswer(catalog, w, {}), found)
    check(from)
  })

  test.for(feeCards)('the wallet report and /rate, for %s alone', (id) => {
    const from = found.length
    const spending = { lines: typicalSpendLines(catalog), typical: true }
    const name = (cardId: string) =>
      catalog.cards.find((c) => c.id === cardId)?.name ?? cardId
    const r = walletReport(
      catalog,
      { cards: [{ id, picks: {} }], memberships: [], valuations: {} },
      TODAY,
      spending,
      '2026.12.06',
    )
    scan(`report ${id}`, walletReportText(catalog, r), found)
    scan(`/rate ${id}`, rateHeadline(r), found)
    for (const voice of ['I', 'neutral'] as const)
      scan(
        `/rate picture ${id}`,
        ratePictureText(r, r.best, name, TODAY, voice),
        found,
      )
    for (const s of cardShares(catalog, r))
      scan(`/rate share ${id}`, shareFigures(s), found)
    for (const v of r.feeCards) scan(`/rate fee ${id}`, feeFigure(v.net), found)
    check(from)
  })

  test('every allowance still matches something', () => {
    expect(unused(found, ALLOWED)).toEqual([])
  })
})
