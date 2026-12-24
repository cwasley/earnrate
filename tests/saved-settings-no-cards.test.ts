import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { run } from '../src/cli/run.ts'
import { JsonWalletStore } from '../src/data/store.ts'
import type { OfferComparison } from '../src/engine/offers.ts'
import { TODAY } from './golden/fixtures.ts'
import { memoryBackend, text } from './helpers.ts'
import {
  catalog,
  closeClients,
  connect,
  serve,
  walletCopy,
} from './mcp-helpers.ts'

afterEach(closeClients)

const HISTORY_ONLY = `past_cards:
  - id: chase-sapphire-preferred
    closed: 2026-12
cards: []
`

const SAVED_NO_CARDS = `memberships: [amazon-prime]
valuations:
  UR: 1.5
skipped_issuers: [capital-one]
${HISTORY_ONLY}`

const hosted = () =>
  serve({
    savedWallets: 'account',
    store: new JsonWalletStore(catalog, memoryBackend(), 'your saved wallet'),
  })

const order = (o: OfferComparison) => o.offers.map((x) => x.cardId)
const ruledOut = (o: OfferComparison, id: string) =>
  o.offers.find((x) => x.cardId === id)?.ineligible ?? null

describe('a saved wallet with no cards', () => {
  test("the tester's repro: a closed card kept in the history is likely not eligible", async () => {
    const client = await hosted()
    await client.callTool({
      name: 'add_card',
      arguments: { cardId: 'chase-sapphire-preferred' },
    })
    await client.callTool({
      name: 'remove_card',
      arguments: { cardId: 'chase-sapphire-preferred', keepHistory: true },
    })
    const result = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: {
        compare: ['chase-sapphire-preferred', 'chase-sapphire-reserve'],
      },
    })
    const offers = result.structuredContent as OfferComparison
    // Closer to paying off without its bonus than the Reserve is with one.
    expect(order(offers)).toEqual([
      'chase-sapphire-preferred',
      'chase-sapphire-reserve',
    ])
    expect(ruledOut(offers, 'chase-sapphire-preferred')).not.toBeNull()
    expect(text(result)).toMatch(
      /^From your hosted earnrate wallet: your card history\.\n/,
    )
    expect(text(result)).toContain(ruledOut(offers, 'chase-sapphire-preferred'))
  })

  test('every-card offer rankings count the history too', async () => {
    const client = await connect(await walletCopy(SAVED_NO_CARDS))
    const result = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: { kind: 'points' },
    })
    const offers = result.structuredContent as OfferComparison
    expect(ruledOut(offers, 'chase-sapphire-preferred')).not.toBeNull()
    expect(order(offers).at(-1)).toBe('chase-sapphire-preferred')
    expect(text(result)).toMatch(
      /^From the wallet file on this computer \(.*\): your card history, memberships, banks to leave out and point values\.\n/,
    )
    expect(text(result)).toContain(
      'Leaves out cards from Capital One, as you asked.',
    )
  })

  test('settings given with the call replace the saved ones, and the header says only what was used', async () => {
    const client = await connect(await walletCopy(SAVED_NO_CARDS))
    const result = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: {
        compare: ['chase-sapphire-preferred'],
        memberships: [],
        skippedIssuers: [],
        valuation: 'flat',
      },
    })
    expect(text(result)).toMatch(/^From .*: your card history\.\n/)
  })

  test('cards named for one answer use the saved history and say so', async () => {
    const client = await connect(await walletCopy(HISTORY_ONLY))
    const result = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: {
        compare: ['chase-sapphire-preferred'],
        cards: [{ cardId: 'citi-double-cash' }],
      },
    })
    const offers = result.structuredContent as OfferComparison
    expect(ruledOut(offers, 'chase-sapphire-preferred')).not.toBeNull()
    expect(text(result)).toMatch(
      /^For the cards named in this conversation\. Using your saved card history\.\n/,
    )
  })

  test.each([
    ['best_card_for_purchase', { merchant: 'Whole Foods' }],
    ['cheat_sheet', {}],
    ['simulate_spending', {}],
  ])(
    '%s from every card says the saved settings it used came from the wallet',
    async (name, args) => {
      const client = await hosted()
      await client.callTool({
        name: 'set_memberships',
        arguments: { memberships: ['amazon-prime'] },
      })
      const result = await client.callTool({ name, arguments: args })
      expect(text(result)).toMatch(
        /^From your hosted earnrate wallet: your memberships\.\n/,
      )
      if (name !== 'simulate_spending')
        expect(text(result)).toContain('Amazon Prime')
      const given = await client.callTool({
        name,
        arguments: { ...args, memberships: [] },
      })
      expect(text(given)).not.toMatch(/^From /)
    },
  )

  test('best_cards_for leads with its title and says the saved settings still apply', async () => {
    const client = await hosted()
    await client.callTool({
      name: 'set_memberships',
      arguments: { memberships: ['amazon-prime'] },
    })
    const result = await client.callTool({
      name: 'best_cards_for',
      arguments: { category: 'dining' },
    })
    expect(text(result)).toMatch(/^Best cards for restaurants\n/)
    expect(text(result)).toContain(
      'Ranked from every card earnrate knows. Your saved memberships still apply.',
    )
    const narrowed = await client.callTool({
      name: 'best_cards_for',
      arguments: { category: 'dining', noAnnualFee: true },
    })
    expect(text(narrowed)).toMatch(/^Your saved memberships still apply\.$/m)
  })

  test('with nothing saved, no header', async () => {
    const client = await hosted()
    for (const [name, args] of [
      ['compare_welcome_offers', {}],
      ['best_card_for_purchase', { merchant: 'Whole Foods' }],
      ['cheat_sheet', {}],
    ] as const) {
      const result = await client.callTool({ name, arguments: args })
      expect(text(result), name).not.toMatch(/^From /)
    }
  })

  test('the CLI counts the history with no cards, and with cards named', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-cli-'))
    const file = path.join(dir, 'wallet.yaml')
    await writeFile(file, HISTORY_ONLY)
    for (const extra of [[], ['--cards', 'citi-double-cash']]) {
      let stdout = ''
      const code = await run(
        [
          'offers',
          '--compare',
          'chase-sapphire-preferred,chase-sapphire-reserve',
          ...extra,
        ],
        {
          env: { EARNRATE_MISSED_MERCHANTS: 'off', [WALLET_ENV_VAR]: file },
          today: TODAY,
          stdout: (t) => (stdout += t),
          stderr: () => undefined,
        },
      )
      expect(code).toBe(0)
      expect(stdout).toMatch(
        /^ 1\. Chase Sapphire Preferred Card\n[^]*Chase says you may not get this bonus again[^]*^ 2\. Chase Sapphire Reserve/m,
      )
    }
  })
})
