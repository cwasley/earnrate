import { readFile } from 'node:fs/promises'
import { afterEach, describe, expect, test } from 'vitest'
import { parseWalletYaml } from '../src/format/wallet-yaml.ts'
import { JsonWalletStore } from '../src/data/store.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { compareOffers } from '../src/engine/offers.ts'
import { ExplorationSchema, OfferComparisonSchema } from '../src/mcp/schemas.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { EXAMPLE_WALLET, memoryBackend, text } from './helpers.ts'
import { catalog, closeClients, serve } from './mcp-helpers.ts'

afterEach(closeClients)

test('exploration accepts older rankings without activationClosed', () => {
  const result = exploreCards(
    catalog,
    {
      merchant: 'Whole Foods',
      category: null,
      amount: null,
      channel: null,
      date: '2026-12-16',
    },
    { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
  )
  const current = ExplorationSchema.parse(result)
  expect(current.ranked[0]?.activationClosed).toBe(false)
  for (const entry of current.ranked) delete entry.activationClosed
  expect(ExplorationSchema.safeParse(current).success).toBe(true)
})

test('offer comparison accepts older answers without days', () => {
  const result = compareOffers(
    catalog,
    WalletSchema.parse({}),
    { kind: 'any', business: false, noAnnualFee: false, includeHeld: false },
    '2026-12-16',
  )
  const current = OfferComparisonSchema.parse({ ...result, membersOnly: [] })
  expect(current.offers.some((o) => typeof o.days === 'number')).toBe(true)
  for (const offer of current.offers) delete offer.days
  expect(OfferComparisonSchema.safeParse(current).success).toBe(true)
})

describe('wallet setup', () => {
  test("every tool's answer matches its declared output schema", async () => {
    // A client that has listed the tools checks each answer against its
    // outputSchema, as Claude Desktop does.
    const parsed = parseWalletYaml(
      await readFile(EXAMPLE_WALLET, 'utf8'),
      catalog,
    )
    if (typeof parsed === 'string') throw new Error(parsed)
    const client = await serve({
      savedWallets: 'account',
      store: new JsonWalletStore(
        catalog,
        memoryBackend(JSON.stringify(parsed)),
        'your saved wallet',
      ),
    })
    const { tools } = await client.listTools()
    const calls: [string, Record<string, unknown>][] = [
      ['list_wallet', {}],
      ['best_card_for_purchase', { merchant: 'Whole Foods', amount: 80 }],
      [
        'best_card_for_purchase',
        { merchant: 'Costco', cards: [{ cardId: 'amex-gold' }] },
      ],
      [
        'best_card_for_purchase',
        {
          merchant: "Dunkin'",
          amount: 10,
          cards: [{ cardId: 'amex-gold', enrolled: ['dunkin'] }],
        },
      ],
      [
        'best_card_for_purchase',
        {
          merchant: 'Uber',
          amount: 40,
          date: '2026-12-10',
          cards: [{ cardId: 'amex-platinum', enrolled: ['uber-cash'] }],
        },
      ],
      ['resolve_merchant', { merchant: 'Costco' }],
      ['cheat_sheet', {}],
      ['cheat_sheet', { everyCard: true, noAnnualFee: true }],
      ['best_cards_for', { category: 'gas' }],
      ['simulate_spending', {}],
      ['simulate_spending', { compareToWallet: true }],
      ['compare_welcome_offers', {}],
      [
        'compare_welcome_offers',
        {
          cards: [{ cardId: 'capital-one-quicksilver' }],
          monthlySpending: 5000,
        },
      ],
      [
        'compare_welcome_offers',
        {
          compare: ['amex-platinum', 'chase-sapphire-preferred'],
          noCardYet: true,
          monthlySpending: 300,
        },
      ],
      ['simulate_spending', { monthlySpending: 750 }],
      [
        'search_cards',
        {
          query: 'chase sapphire reserve',
          monthlySpending: 1500,
          wouldUse: [],
        },
      ],
      ['search_cards', { query: 'gold' }],
      ['search_cards', { query: 'amex gold' }],
      ['search_cards', { query: 'td-bank-nordstrom-visa' }],
      ['search_cards', { query: 'sapphire' }],
      ['search_cards', { query: 'amex platinum' }],
      ['search_cards', { query: 'venture x rewards' }],
      ['simulate_spending', { cards: [{ cardId: 'capital-one-venture-x' }] }],
      ['add_card', { cardId: 'chase-freedom-unlimited' }],
      [
        'update_card',
        { cardId: 'chase-freedom-unlimited', checkoutLabel: 'CFU' },
      ],
      [
        'record_purchase',
        { cardId: 'amex-gold', merchant: 'Whole Foods', amount: 20 },
      ],
      [
        'update_card',
        { cardId: 'amex-blue-cash-preferred', enrolled: ['disney-streaming'] },
      ],
      [
        'record_purchase',
        { cardId: 'amex-blue-cash-preferred', merchant: 'Disney+', amount: 11 },
      ],
      ['list_wallet', {}],
      ['set_memberships', { memberships: ['amazon-prime', 'costco'] }],
      [
        'set_point_values',
        { values: { 'Chase points': 1.5 }, profile: 'points-heavy' },
      ],
      ['remove_card', { cardId: 'chase-freedom-unlimited', keepHistory: true }],
      [
        'set_card_history',
        {
          pastCards: [
            { cardId: 'chase-freedom-unlimited', closed: '2026-10' },
            {
              cardId: 'chase-sapphire-preferred',
              opened: '2019-04',
              bonusReceived: '2019-07',
            },
          ],
        },
      ],
      ['compare_welcome_offers', { compare: ['chase-sapphire-preferred'] }],
      ['export_wallet', {}],
      [
        'delete_wallet',
        { confirm: true, cards: parsed.cards.length, saved: 5 },
      ],
      ['switch_wallet', {}],
    ]
    const called = new Set<string>()
    for (const [name, args] of calls) {
      const result = await client.callTool({ name, arguments: args })
      expect(result.isError, `${name}: ${text(result)}`).toBeFalsy()
      called.add(name)
    }
    expect(
      tools
        .map((t) => t.name)
        .filter((n) => !called.has(n) && n !== 'import_wallet'),
    ).toEqual([])
  }, 90_000)
})
