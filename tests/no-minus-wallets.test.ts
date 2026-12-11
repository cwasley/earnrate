import { afterEach, beforeAll, describe, expect, test } from 'vitest'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { run } from '../src/cli/run.ts'
import { loadCatalog } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { closeClients, connect, walletCopy } from './mcp-helpers.ts'
import {
  EVERY_CARD,
  scan,
  sweptCards,
  SWEEP_TIMEOUT,
  unused,
} from './no-minus-helpers.ts'
import {
  ALLOWED,
  check,
  found,
  listed,
  TODAY,
} from './no-minus-wallets-helpers.ts'

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
})
afterEach(closeClients)

// Each simulation ranks every card beside the wallet, so it runs for no
// wallet and for the cards whose fee is likeliest to outweigh them.
const simulated = new Set([
  '',
  ...listed.filter((c) => (c.annual_fee ?? 0) >= 395).map((c) => c.id),
])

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

  test('every allowance still matches something', () => {
    expect(unused(found, ALLOWED)).toEqual([])
  })
})
