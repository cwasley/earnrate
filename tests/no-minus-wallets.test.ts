import { feeVerdict } from '../src/engine/fee-verdict.ts'
import { afterEach, beforeAll, describe, expect, test } from 'vitest'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { run } from '../src/cli/run.ts'
import { loadCatalog } from '../src/data/load.ts'
import { feeWorthAnswer, feeWorthKit } from '../src/engine/fee-worth.ts'
import {
  keepOrReplace,
  keepOrReplaceText,
} from '../src/engine/keep-or-replace.ts'
import type { Spending } from '../src/engine/renewal.ts'
import {
  resolveSpendLines,
  spendLineFor,
  typicalSpendLines,
} from '../src/engine/simulate.ts'
import {
  breakdownText,
  cardShares,
  feeCardCreditsShort,
  feeCardKeepShort,
  gapText,
  nextText,
  shareCreditsShort,
  walletReport,
  walletReportText,
} from '../src/engine/wallet-report.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { feeFigure, shareFigures } from '../site/rate/fee-figures.ts'
import {
  amountText,
  comparisonRows,
  rateHeadline,
} from '../site/rate/picture-text.ts'
import { closeClients, connect, walletCopy } from './mcp-helpers.ts'
import {
  EVERY_CARD,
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

  test(
    "simulate --all for one issuer at tiny spending, where fee cards' credits don't cover their fees",
    async () => {
      const from = found.length
      const wallet = await walletCopy('cards: []\n')
      const issuers = EVERY_CARD
        ? [
            ...new Set(
              listed
                .filter((c) => (c.annual_fee ?? 0) > 0)
                .map((c) => c.issuer),
            ),
          ]
        : ['amex', 'citi']
      let costs = 0
      for (const issuer of issuers)
        for (const business of EVERY_CARD ? [false, true] : [false]) {
          const argv = [
            'simulate',
            'dining=10',
            '--all',
            '--issuer',
            issuer,
            ...(business ? ['--business'] : []),
          ]
          let out = ''
          await run(argv, {
            env: { EARNRATE_MISSED_MERCHANTS: 'off', [WALLET_ENV_VAR]: wallet },
            today: TODAY,
            stdout: (t) => (out += t),
            stderr: (t) => (out += t),
          })
          if (/ · costs \$[\d,]+ if you'd use/.test(out)) costs++
          scan(`earnrate ${argv.join(' ')}`, out, found)
        }
      check(from)
      expect(costs).toBeGreaterThan(0)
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
    if (w !== null) {
      const v = feeVerdict(catalog, w, TODAY)
      scan(`fee worth ${id}`, v, found)
      scan(`fee worth ${id}`, feeWorthAnswer(catalog, w, {}, v.sentence), found)
    }
    check(from)
  })

  test.for(feeCards)(
    'the wallet report and /rate, for %s alone and beside a no-fee card, at typical and tiny spending',
    (id) => {
      const from = found.length
      const typical = { lines: typicalSpendLines(catalog), typical: true }
      const tiny = {
        lines: resolveSpendLines(catalog, [
          spendLineFor(catalog, 'Dining', 10),
          spendLineFor(catalog, 'Groceries', 5),
        ]),
        typical: false,
      }
      const setups: [string[], Spending][] = [
        [[], typical],
        [[], tiny],
        [['citi-double-cash'], typical],
        ...(EVERY_CARD
          ? ([
              [['citi-double-cash'], tiny],
              [['amex-gold'], tiny],
            ] as [string[], Spending][])
          : []),
      ]
      const name = (cardId: string) =>
        catalog.cards.find((c) => c.id === cardId)?.name ?? cardId
      for (const [others, spending] of setups) {
        if (others.includes(id)) continue
        const where = `${id} [${others.join(', ')}] ${spending.typical ? 'typical' : 'tiny'}`
        const r = walletReport(
          catalog,
          {
            cards: [id, ...others].map((cardId) => ({ id: cardId, picks: {} })),
            memberships: [],
            valuations: {},
          },
          TODAY,
          spending,
          '2026.12.06',
        )
        scan(`report ${where}`, walletReportText(catalog, r), found)
        scan(`/rate ${where}`, rateHeadline(r), found)
        scan(`/rate ${where}`, nextText(catalog, r.next), found)
        for (const voice of ['you', 'neutral'] as const)
          scan(
            `/rate rows ${where}`,
            comparisonRows(r, r.best, name, voice).map((row) => ({
              label: row.label,
              amount: row.value === null ? '' : amountText(row.value),
            })),
            found,
          )
        const shares = cardShares(catalog, r)
        for (const s of shares) {
          scan(`/rate share ${where}`, shareFigures(s), found)
          scan(
            `/rate share ${where}`,
            shareCreditsShort(
              s,
              r.credits.find((c) => c.cardId === s.cardId),
            ),
            found,
          )
        }
        for (const voice of ['you', 'neutral'] as const) {
          scan(`/rate ${where}`, breakdownText(catalog, r, voice), found)
          for (const g of r.gaps)
            scan(`/rate gap ${where}`, gapText(catalog, g, voice), found)
          for (const v of r.feeCards) {
            scan(`/rate fee ${where}`, feeFigure(v.net), found)
            scan(`/rate fee ${where}`, feeCardCreditsShort(v, voice), found)
            const s = shares.find((x) => x.cardId === v.cardId)
            if (s) {
              scan(
                `/rate fee ${where}`,
                feeCardKeepShort(catalog, s, v, voice),
                found,
              )
              scan(`/rate fee ${where}`, shareFigures(s, v, voice), found)
            }
          }
        }
      }
      check(from)
    },
  )

  test('every allowance still matches something', () => {
    expect(unused(found, ALLOWED)).toEqual([])
  })
})
