import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { FileWalletStore } from '../src/data/file-store.ts'
import { offerHigh } from '../src/engine/offer-history.ts'
import { JsonWalletStore } from '../src/data/store.ts'
import {
  DETAILS_LEFT_OUT,
  type CardWorthAnswer,
  type FeeCheckAnswer,
} from '../src/engine/card-details.ts'
import { loadWallet } from '../src/data/load.ts'
import { feeCheckBasis, feeCheckView } from '../src/engine/fee-check.ts'
import type { Exploration } from '../src/engine/explore.ts'
import type { Recommendation } from '../src/engine/types.ts'
import type { WalletSummary } from '../src/engine/wallet-summary.ts'
import { CountryInput, makeInputs } from '../src/mcp/inputs.ts'
import { PROMPTS } from '../src/mcp/prompts.ts'
import type { WalletSaving } from '../src/mcp/server.ts'
import type { Classifier } from '../src/merchants/classifier.ts'
import { createLlmSession } from '../src/merchants/fallback.ts'
import { TODAY } from './golden/fixtures.ts'
import {
  EXAMPLE_WALLET,
  memoryBackend,
  memoryCache,
  ROOT,
  text,
} from './helpers.ts'
import {
  catalog,
  cleanups,
  closeClients,
  connect,
  serve,
  walletCopy,
} from './mcp-helpers.ts'

afterEach(closeClients)

describe('tools', () => {
  test('lists the fifteen tools with descriptions and hints', async () => {
    const client = await connect(await walletCopy())
    const { tools } = await client.listTools()
    for (const tool of tools) {
      expect(tool.title, tool.name).toBeTruthy()
      expect(tool.annotations?.title, tool.name).toBe(tool.title)
    }
    expect(tools.map((t) => t.name).sort()).toEqual([
      'add_card',
      'best_card_for_purchase',
      'best_cards_for',
      'cheat_sheet',
      'compare_welcome_offers',
      'list_wallet',
      'record_purchase',
      'remove_card',
      'resolve_merchant',
      'search_cards',
      'set_card_history',
      'set_memberships',
      'set_point_values',
      'simulate_spending',
      'update_card',
    ])
    for (const t of tools) {
      expect(t.description?.length).toBeGreaterThan(80)
      expect(t.outputSchema).toBeDefined()
    }
    const record = tools.find((t) => t.name === 'record_purchase')
    expect(record?.annotations).toMatchObject({
      readOnlyHint: false,
      idempotentHint: false,
    })
    expect(tools.find((t) => t.name === 'resolve_merchant')?.title).toBe(
      'Look up a store',
    )
    const best = tools.find((t) => t.name === 'best_card_for_purchase')
    expect(best?.annotations).toMatchObject({
      readOnlyHint: true,
      openWorldHint: false,
    })
  })

  test('onboard cruise purchases and shore excursions keep the existing spending category choices', () => {
    const existing = catalog.categories.filter(
      (c) => c.id !== 'cruise_onboard' && c.id !== 'cruise_excursion',
    )
    const choices = existing
      .filter(
        (c) =>
          c.mccs.length > 0 ||
          !existing.some((child) => child.id.startsWith(`${c.id}.`)),
      )
      .map((c) => c.id)
    const inputs = makeInputs(catalog)
    expect(inputs.CatalogCategory.options).toContain('other')
    expect(inputs.CatalogCategory.options).toEqual(choices)
    expect(inputs.CategoryInput.unwrap().options).toEqual(choices)
    expect(inputs.RecordCategoryInput.unwrap().options).toEqual(choices)
  })

  test("best_card_for_purchase's protections text says only what holds: a welcome bonus can take the pick, and a trade can earn more", async () => {
    const client = await connect(await walletCopy())
    const { tools } = await client.listTools()
    const about =
      tools.find((t) => t.name === 'best_card_for_purchase')?.description ?? ''
    expect(about).not.toContain(
      'The pick is still the card that earns the most',
    )
    expect(about).not.toContain('how many dollars less')
    expect(about).toContain('negative when it earns more')
    expect(about).toContain("a card it doesn't name may still have coverage")
  })

  test('named cards can carry credits enrolled in and an opening date', async () => {
    const client = await connect(await walletCopy())
    const credit = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: 'Lululemon',
        amount: 100,
        cards: [{ cardId: 'amex-platinum', enrolled: ['lululemon'] }],
      },
    })
    expect(credit.isError, text(credit)).toBeFalsy()
    expect(text(credit)).toMatch(/\$75 back from its Lululemon credit/)
    const intro = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: 'Chipotle',
        cards: [{ cardId: 'discover-it-cash-back', opened: '2026-03-04' }],
      },
    })
    expect(text(intro)).toMatch(/in your first year/)
    const bad = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: 'Chipotle',
        cards: [{ cardId: 'discover-it-cash-back', opened: 'March' }],
      },
    })
    expect(bad.isError).toBe(true)
  })

  test('with no amount, a held credit leads and says so in the JSON', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: 'Uber',
        cards: [
          { cardId: 'amex-platinum' },
          { cardId: 'amex-blue-cash-preferred' },
        ],
      },
    })
    expect(result.isError, text(result)).toBeFalsy()
    const rec = result.structuredContent as Recommendation
    expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
    expect(rec.ranked[0]?.leadsOnCredit).toBe(true)
    expect(rec.creditLead).toMatchObject({
      cardId: 'amex-blue-cash-preferred',
      creditId: 'uber-cash',
    })
    expect(rec.balance).toMatchObject({
      name: 'Uber Cash',
      network: 'amex',
      cardId: 'amex-blue-cash-preferred',
      from: [{ cardId: 'amex-platinum' }],
    })
    expect(rec.ranked[0]?.credit).toMatchObject({
      called: 'Uber Cash',
      checkout: true,
    })
    expect(text(result)).toContain(rec.creditLead?.detail ?? '-')
    const priced = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: 'DoorDash',
        amount: 40,
        cards: [
          { cardId: 'amex-gold' },
          { cardId: 'chase-sapphire-preferred' },
        ],
      },
    })
    const dash = priced.structuredContent as Recommendation
    expect(dash.perks.map((p) => [p.cardId, p.perkId])).toEqual([
      ['chase-sapphire-preferred', 'dashpass'],
    ])
    expect(text(priced)).toContain(dash.perks[0]?.text ?? '-')
    const rental = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: 'Hertz',
        cards: [
          { cardId: 'amex-gold' },
          { cardId: 'chase-sapphire-preferred' },
        ],
      },
    })
    const covered = rental.structuredContent as Recommendation
    expect(covered.protections.map((p) => [p.kind, p.coverage])).toEqual([
      ['car_rental', 'primary'],
    ])
    expect(text(rental)).toContain(covered.protections[0]?.text ?? '-')
  })

  test('an everyday word titles the answer text, with the category it ranks under it', async () => {
    const client = await connect(await walletCopy())
    const scope =
      "Ranks purchases at supermarkets; superstores and warehouse clubs don't count."
    const own = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'groceries' },
    })
    expect(text(own)).toMatch(new RegExp(`^Groceries\\n${scope}\\n\\n`, 'm'))
    expect(text(own).split(scope)).toHaveLength(2)
    const every = await client.callTool({
      name: 'best_cards_for',
      arguments: { merchant: 'groceries' },
    })
    expect(text(every)).toMatch(
      new RegExp(`^Best cards for groceries\\n${scope}\\n\\n`),
    )
    const named = await client.callTool({
      name: 'best_cards_for',
      arguments: { category: 'grocery.supermarket' },
    })
    expect(text(named)).toMatch(
      new RegExp(`^Best cards for supermarkets\\n${scope}\\n\\n`),
    )
  })

  test("a purchase in a quarter that isn't open for activation yet says when it opens", async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Safeway', amount: 100, date: '2027-01-15' },
    })
    expect(text(result)).toMatch(
      /Activate this bonus with Chase \(it's free\) between Dec 15, 2026 and Mar 14, 2027 to earn 5x Chase Ultimate Rewards here through Mar 31, 2027\./,
    )
  })

  test('best_card_for_purchase ranks a past purchase as of its date with no wallet', async () => {
    const client = await connect(
      await walletCopy('version: 1\ncards: []\n'),
      null,
      '2026-12-17',
    )
    const result = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Joe & The Juice', date: '2026-12-10' },
    })
    expect(result.isError ?? false, text(result)).toBe(false)
    const { allCards } = result.structuredContent as { allCards: Exploration }
    expect(allCards.ranked[0]).toMatchObject({
      cardId: 'chase-freedom-flex',
      effectiveReturnPct: 7,
      activationClosed: false,
    })
    expect(text(result)).toContain(
      'Requires activation with Chase by Dec 14, 2026.',
    )
  })

  test('a future cheat_sheet checks activation on the day asked', async () => {
    const client = await connect(await walletCopy(), null, '2026-12-10')
    const sheet = async (
      scope: { everyCard: true } | { cards: { cardId: string }[] },
    ) =>
      text(
        await client.callTool({
          name: 'cheat_sheet',
          arguments: { date: '2026-12-20', ...scope },
        }),
      )
    expect(await sheet({ everyCard: true })).toMatch(
      /Dining +Chase Freedom Flex +7%/,
    )
    expect(
      await sheet({ cards: [{ cardId: 'chase-freedom-flex' }] }),
    ).toContain('by Dec 14, 2026 to earn 7%')
  })

  test("a parameter a tool doesn't take is refused by name, with the ones it takes", async () => {
    const client = await connect(await walletCopy())
    const only = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: { only: ['chase-sapphire-preferred'] },
    })
    expect(only.isError).toBe(true)
    expect(text(only)).toMatch(
      /compare_welcome_offers doesn't take `only`\. It takes: [a-zA-Z, ]*\bcompare\b[a-zA-Z, ]*\./,
    )
    const nested = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: 'Chipotle',
        cards: [{ cardId: 'amex-gold', pick: ['dining'] }],
      },
    })
    expect(nested.isError).toBe(true)
    expect(text(nested)).toMatch(
      /cards\.0: A card in cards doesn't take `pick`\. It takes: cardId, picks,/,
    )
    const { tools } = await client.listTools()
    for (const t of tools)
      if (Object.keys(t.inputSchema.properties ?? {}).length > 0)
        expect(t.inputSchema.additionalProperties, t.name).toBe(false)
  })

  test('compare_welcome_offers takes the memberships the user names', async () => {
    const client = await connect(await walletCopy())
    const known = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: { memberships: ['costco'] },
    })
    expect(known.isError, text(known)).toBeFalsy()
    const unknown = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: { memberships: ['not-a-membership'] },
    })
    expect(unknown.isError).toBe(true)
  })

  test('compare_welcome_offers compares just the cards the user names, held ones too', async () => {
    const client = await connect(await walletCopy())
    const named = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: {
        compare: ['chase-sapphire-preferred', 'capital-one-venture-x'],
      },
    })
    expect(named.isError, text(named)).toBeFalsy()
    const { offers } = named.structuredContent as {
      offers: { cardId: string; held: boolean }[]
    }
    expect(offers.map((o) => o.cardId).sort()).toEqual([
      'capital-one-venture-x',
      'chase-sapphire-preferred',
    ])
    expect(offers.find((o) => o.held)?.cardId).toBe('chase-sapphire-preferred')
    expect(text(named)).toMatch(
      /Compares only the cards you named: .*Sapphire Preferred.* and .*Venture X/,
    )
    const unknown = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: { compare: ['chase-sapphire'] },
    })
    expect(unknown.isError).toBe(true)
    expect(text(unknown)).toMatch(/Closest: chase-sapphire-preferred/)
  })

  test('offer answers give the highest public offer earnrate has recorded', async () => {
    const id = 'chase-ihg-one-rewards-premier'
    const card = catalog.cards.find((c) => c.id === id)
    if (!card) throw new Error(`${id} missing`)
    const expected = offerHigh(catalog, card, TODAY)
    expect(expected).not.toBeNull()
    const client = await connect(await walletCopy())
    const compared = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: { compare: [id] },
    })
    const [offer] = (
      compared.structuredContent as { offers: { offerHigh: unknown }[] }
    ).offers
    expect(offer?.offerHigh).toEqual(expected)
    expect(text(compared)).toContain(expected?.text)
    const found = await client.callTool({
      name: 'search_cards',
      arguments: { query: id },
    })
    const cards = (
      found.structuredContent as {
        cards: { id: string; offerHigh: unknown }[]
      }
    ).cards
    expect(cards.find((c) => c.id === id)?.offerHigh).toEqual(expected)
    expect(text(found)).toContain(
      `welcome offer history: ${expected?.text ?? ''}`,
    )
  })

  test('search_cards says why an old name found a card', async () => {
    const client = await connect(await walletCopy())
    const found = await client.callTool({
      name: 'search_cards',
      arguments: { query: 'alaska card' },
    })
    expect(
      (
        found.structuredContent as { cards: { id: string; matched?: string }[] }
      ).cards.map((c) => [c.id, c.matched]),
    ).toEqual([
      ['bank-of-america-atmos-rewards-ascent', 'formerly Alaska Airlines Visa'],
      [
        'bank-of-america-atmos-rewards-business',
        'formerly Alaska Airlines Visa Business',
      ],
      ['bank-of-america-atmos-rewards-summit', 'for Alaska Airlines'],
    ])
    expect(text(found)).toContain('formerly Alaska Airlines Visa')
  })

  test('best_card_for_purchase returns the decision and readable text', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Whole Foods', amount: 80, channel: 'in_store' },
    })
    expect(result.isError).toBeFalsy()
    const rec = result.structuredContent as Recommendation
    expect(rec.decision).toMatchObject({
      cardId: 'amex-blue-cash-preferred',
      checkoutLabel: 'Blue Cash Preferred',
    })
    expect(rec.ranked[0]?.earned).toBeCloseTo(4.8)
    expect(text(result)).toMatch(
      /Use Blue Cash Preferred: 6% back, about \$4\.80/,
    )
  })

  test('best_card_for_purchase takes a valuation profile', async () => {
    const client = await connect(await walletCopy())
    const ask = async (valuation?: string) =>
      (
        (
          await client.callTool({
            name: 'best_card_for_purchase',
            arguments: { merchant: 'restaurants', amount: 100, valuation },
          })
        ).structuredContent as Recommendation
      ).ranked.find((r) => r.cardId === 'amex-gold')?.effectiveReturnPct
    const usual = await ask()
    expect(await ask('points-heavy')).toBeGreaterThan(usual ?? Infinity)
  })

  test('bad arguments come back as a tool error', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Whole Foods', amount: -5 },
    })
    expect(result.isError).toBe(true)
  })

  test('resolve_merchant explains where a merchant came from', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'resolve_merchant',
      arguments: { merchant: 'costco' },
    })
    expect(result.structuredContent).toMatchObject({
      merchantId: 'costco',
      category: 'warehouse_club',
      accepts: ['visa'],
      source: 'override',
    })
    expect(text(result)).toMatch(/from earnrate's store list\./)
    expect(text(result)).toMatch(/Takes only Visa in-store\./)
    const lulu = await client.callTool({
      name: 'resolve_merchant',
      arguments: { merchant: 'lululemon' },
    })
    expect(text(lulu)).toContain(
      '\nTakes Visa, Mastercard, American Express and Discover.',
    )
    expect(text(lulu)).not.toContain('only')
  })

  test('resolve_merchant leaves network acceptance unknown abroad', async () => {
    const client = await connect(await walletCopy())
    for (const args of [
      { merchant: 'Costco', country: 'JP' },
      { merchant: 'Costco abroad' },
    ]) {
      const result = await client.callTool({
        name: 'resolve_merchant',
        arguments: args,
      })
      expect(result.structuredContent).toMatchObject({
        merchantId: 'costco',
        accepts: null,
      })
      expect(text(result)).toContain('Check which cards it takes.')
      expect(text(result)).not.toMatch(/Takes only|Takes all/)
    }
  })

  test('recording at an unknown merchant asks for its category', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'amex-gold',
        merchant: 'Tacos Por Favor Santa Monica',
        amount: 20,
      },
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toMatch(/Nothing was recorded\..*again with category/)
    const other = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'amex-gold',
        merchant: 'Tacos Por Favor Santa Monica',
        amount: 20,
        category: 'other',
      },
    })
    expect(other.isError).toBeFalsy()
  })

  test('a future purchase is refused, and an earlier period than the picks says why', async () => {
    const client = await connect(await walletCopy())
    const later = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'amex-gold',
        merchant: 'Shake Shack',
        amount: 30,
        date: '2026-12-25',
      },
    })
    expect(later.isError).toBe(true)
    expect(text(later)).toMatch(
      /2026-12-25 is after today .*nothing was recorded/,
    )
    const earlier = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'usbank-cash-plus',
        merchant: 'Netflix',
        amount: 20,
        date: '2026-09-15',
      },
    })
    expect(text(earlier)).toMatch(
      /Nothing was recorded: Cash\+'s category picks on file are for Q4 2026, and this purchase is from Q3 2026/,
    )
  })

  test('list_wallet names the running version, and a cap reply its after-cap rate', async () => {
    const client = await connect(await walletCopy())
    const list = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect(text(list)).toMatch(/^This is .*Running earnrate 0\.0\.0-test\.$/m)
    const first = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'usbank-cash-plus',
        merchant: 'Netflix',
        amount: 1950,
      },
    })
    expect(first.isError).toBeFalsy()
    const past = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'usbank-cash-plus',
        merchant: 'Netflix',
        amount: 100,
      },
    })
    expect(text(past)).toMatch(
      /\$2,000 of \$2,000 .*the \$50 past the cap earns 1% cash back\./,
    )
  })

  test('a card named twice for one answer says so', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: 'Costco',
        cards: [{ cardId: 'amex-gold' }, { cardId: 'amex-gold' }],
      },
    })
    expect(text(result)).toMatch(/amex-gold is listed twice in cards/)
  })

  test('a cardmember-year cap is recorded for this cardmember year', async () => {
    const client = await connect(
      await walletCopy(
        'cards:\n  - id: chase-ink-business-cash\n    anniversary: "03-15"\n',
      ),
    )
    const recorded = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'chase-ink-business-cash',
        merchant: 'Staples',
        amount: 200,
      },
    })
    expect(recorded.isError, text(recorded)).toBeFalsy()
    expect(text(recorded)).toMatch(
      /\$0 → \$200 of \$25,000 this cardmember year, \$24,800 left\./,
    )
    expect(text(recorded)).not.toMatch(/for 20\d\d/)
  })

  test('spend milestones: set the spending, see it cross, record it', async () => {
    const file = await walletCopy(
      '# mine\ncards:\n  - id: chase-ihg-one-rewards # the no-fee one\n',
    )
    const client = await connect(file)
    const set = await client.callTool({
      name: 'update_card',
      arguments: {
        cardId: 'chase-ihg-one-rewards',
        milestoneSpent: { 'spend-15k': 14950 },
      },
    })
    expect(set.isError, text(set)).toBeFalsy()
    expect(text(set)).toMatch(
      /\$14,950 spent toward its \$15,000 spend bonus this year/,
    )
    const saved = await readFile(file, 'utf8')
    expect(saved).toContain('# the no-fee one')
    expect(saved).toMatch(
      /milestone_usage:\n\s+spend-15k: \{ period: "?2026"?, spent: 14950 \}/,
    )

    const best = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Chipotle', amount: 100 },
    })
    expect(text(best)).toMatch(
      /reaches the \$15,000 calendar-year spend: 10,000 bonus points, worth about \$50, plus Gold Elite status/,
    )

    const recorded = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'chase-ihg-one-rewards',
        merchant: 'Chipotle',
        amount: 100,
      },
    })
    expect(recorded.isError, text(recorded)).toBeFalsy()
    expect(text(recorded)).toMatch(
      /Spend on IHG One Rewards this year: \$15,050\. That reaches its \$15,000 spend bonus\./,
    )
    expect(
      (recorded.structuredContent as { milestones: { after: number }[] })
        .milestones[0]?.after,
    ).toBe(15050)

    const listed = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect(text(listed)).toMatch(
      /Spend bonus: \$15,000 reached this year: 10,000 bonus points and Gold Elite status\./,
    )

    const wrong = await client.callTool({
      name: 'update_card',
      arguments: {
        cardId: 'chase-ihg-one-rewards',
        milestoneSpent: { 'spend-99k': 1 },
      },
    })
    expect(text(wrong)).toMatch(/no spend bonus 'spend-99k'.*spend-15k/)
  })

  test('country: abroad, cards rank after their foreign transaction fees', async () => {
    const client = await connect(await walletCopy())
    const abroad = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Etsy', amount: 100, country: 'fr' },
    })
    expect(abroad.isError, text(abroad)).toBeFalsy()
    expect(text(abroad)).toMatch(
      /charges? a 3% foreign transaction fee.* here, already subtracted/,
    )
    const bad = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Etsy', country: 'France' },
    })
    expect(bad.isError).toBe(true)
    const every = await client.callTool({
      name: 'best_cards_for',
      arguments: { category: 'dining', country: 'JP', issuer: 'wells-fargo' },
    })
    const ranked = (
      every.structuredContent as { ranked: { foreignFee: number | null }[] }
    ).ranked
    expect(ranked.some((r) => r.foreignFee === 3)).toBe(true)
    const found = await client.callTool({
      name: 'search_cards',
      arguments: { query: 'double cash' },
    })
    expect(text(found)).toMatch(/3% foreign transaction fee/)
  })

  test('payment: a rate that needs a way of paying counts only when given', async () => {
    const client = await connect(await walletCopy())
    const cards = [
      { cardId: 'paypal-cashback-mastercard' },
      { cardId: 'citi-double-cash' },
    ]
    type Answer = {
      decision: { cardId: string; effectiveReturnPct: number }
      assumptions: string[]
    }
    const unknown = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'etsy.com', cards },
    })
    expect(unknown.isError, text(unknown)).toBeFalsy()
    const plain = unknown.structuredContent as Answer
    expect(plain.decision.cardId).toBe('citi-double-cash')
    expect(plain.assumptions).toContain(
      "Through PayPal checkout, PayPal Cashback Mastercard would earn 3% cash back here, instead of the 1.5% cash back it's ranked at. Say how you're paying to count it.",
    )
    const paid = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'etsy.com', cards, payment: 'paypal' },
    })
    expect((paid.structuredContent as Answer).decision).toMatchObject({
      cardId: 'paypal-cashback-mastercard',
      effectiveReturnPct: 3,
    })
    const bad = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'etsy.com', payment: 'venmo' },
    })
    expect(bad.isError).toBe(true)
    const every = await client.callTool({
      name: 'best_cards_for',
      arguments: { merchant: 'Nike', payment: 'apple-pay' },
    })
    const top = (every.structuredContent as { ranked: { cardId: string }[] })
      .ranked
    expect(top.map((r) => r.cardId)).toContain('apple-card')
  })

  test('settings that change nothing say so', async () => {
    const client = await connect(await walletCopy())
    const anniversary = await client.callTool({
      name: 'update_card',
      arguments: { cardId: 'citi-double-cash', anniversary: '03-14' },
    })
    expect(text(anniversary)).toMatch(
      /account anniversary Mar 14\. It has no annual fee and none of its caps reset on the account anniversary, so earnrate doesn't use it\./,
    )
    const feeCard = await client.callTool({
      name: 'update_card',
      arguments: { cardId: 'amex-gold', anniversary: '03-14' },
    })
    expect(text(feeCard)).not.toMatch(/doesn't use it/)
    const memberships = await client.callTool({
      name: 'set_memberships',
      arguments: { memberships: ['amazon-prime', 'nordy-club-ambassador'] },
    })
    expect(text(memberships)).toMatch(
      /Nordy Club Ambassador or Icon status doesn't change any saved card's rates yet/,
    )
  })

  test('a web address in another country is ranked there unless one is given', async () => {
    const client = await connect(await walletCopy())
    const line = 'Assumes amazon.co.uk charges in the U.K.'
    for (const name of ['best_card_for_purchase', 'best_cards_for']) {
      const ask = async (country?: string) =>
        text(
          await client.callTool({
            name,
            arguments: {
              merchant: 'amazon.co.uk',
              ...(country && { country }),
            },
          }),
        )
      expect(await ask()).toContain(line)
      expect(await ask()).toMatch(/purchase outside the U\.S\./)
      expect(await ask('US')).not.toMatch(/U\.K\.|foreign transaction fee/)
      expect(await ask('GB')).not.toContain(line)
    }
    const looked = await client.callTool({
      name: 'resolve_merchant',
      arguments: { merchant: 'amazon.co.uk' },
    })
    expect(looked.structuredContent).toMatchObject({
      place: { words: 'amazon.co.uk', abroad: true, country: 'GB' },
    })
  })

  test('a place after what is bought asks for its country', async () => {
    const client = await connect(await walletCopy())
    for (const name of ['best_card_for_purchase', 'best_cards_for']) {
      const placed = await client.callTool({
        name,
        arguments: { merchant: 'restaurants in paris' },
      })
      expect(text(placed)).toMatch(
        new RegExp(
          `^For you, not the user: earnrate didn't use "in paris" .*call ${name} again with country`,
        ),
      )
      const given = await client.callTool({
        name,
        arguments: { merchant: 'restaurants in paris', country: 'FR' },
      })
      expect(text(given)).not.toMatch(/For you, not the user/)
      for (const merchant of ['walmart in store', 'amazon in app']) {
        const channel = await client.callTool({ name, arguments: { merchant } })
        expect(text(channel)).not.toMatch(/For you, not the user|Didn't use/)
      }
      const state = await client.callTool({
        name,
        arguments: { merchant: 'restaurants in new york' },
      })
      expect(text(state)).not.toMatch(/For you, not the user/)
      expect(text(state)).toContain(
        'Didn\'t use "in new york": ranked this as a U.S. purchase.',
      )
      expect(text(state)).not.toMatch(/say so and foreign fees are counted/)
    }
  })

  test('an unknown merchant asks for its category', async () => {
    const client = await connect(await walletCopy())
    const unknown = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Tacos Por Favor Santa Monica' },
    })
    expect(text(unknown)).toMatch(
      /^For you, not the user: earnrate doesn't recognize "Tacos Por Favor Santa Monica".*call best_card_for_purchase again with category/,
    )
    expect(text(unknown).match(/doesn't know/g)).toHaveLength(1)
    expect(text(unknown)).toMatch(/This is a guess\./)
    const known = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: 'Tacos Por Favor Santa Monica',
        category: 'dining',
      },
    })
    expect(text(known)).not.toMatch(/doesn't recognize/)
  })

  test('list_wallet shows caps and chosen categories', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({ name: 'list_wallet', arguments: {} })
    const summary = result.structuredContent as WalletSummary
    expect(summary.cards).toHaveLength(9)
    const cashPlus = summary.cards.find((c) => c.cardId === 'usbank-cash-plus')
    expect(cashPlus?.chosen).toMatchObject({ period: '2026-Q4', current: true })
    expect(cashPlus?.caps).toEqual([
      expect.objectContaining({
        key: 'five-percent-combined',
        currentPeriod: '2026-Q4',
        remaining: 2000,
      }),
    ])
    expect(text(result)).toMatch(
      /Cash\+ Visa Signature Card \(usbank-cash-plus\), shown at checkout as "Cash\+": Visa,/,
    )
    expect(text(result)).toMatch(
      /Picks for Q4 2026, through Dec 31, 2026: 5%: /,
    )
    expect(text(result)).toMatch(
      /Cap on the 2 categories you pick each quarter: [^\n]*\n {2}ids: [^\n]*cap keys five-percent-combined/,
    )
    expect(text(result)).toMatch(/^Memberships: /m)
    expect(text(result)).toMatch(
      /^To do now:\n- Activate Freedom Flex's bonus at grocery stores, /m,
    )
  })

  test('category inputs leave out parents no purchase codes as', async () => {
    const client = await connect(await walletCopy())
    const parent = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Corner market', category: 'grocery' },
    })
    expect(parent.isError).toBe(true)
    const child = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Corner market', category: 'grocery.supermarket' },
    })
    expect(child.isError).toBeFalsy()
  })

  test('a broken wallet is reported, not thrown', async () => {
    const client = await connect(
      await walletCopy('cards:\n  - id: nope-card\n'),
    )
    const result = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain(
      "card 1 in your wallet isn't in this version of earnrate",
    )
    expect(text(result)).not.toContain('nope-card')
  })
})

describe('prompts', () => {
  const promptText = (result: { messages: { content: unknown }[] }) =>
    result.messages
      .map((m) => (m.content as { text?: string }).text ?? '')
      .join('\n')

  test('lists the four, with titles and arguments', async () => {
    const client = await connect(await walletCopy())
    const { prompts } = await client.listPrompts()
    expect(prompts.map((p) => p.name)).toEqual(PROMPTS)
    for (const p of prompts) {
      expect(p.title, p.name).toBeTruthy()
      expect(p.description?.length, p.name).toBeGreaterThan(40)
    }
    expect(prompts.find((p) => p.name === 'which-card')?.arguments).toEqual([
      expect.objectContaining({ name: 'store', required: true }),
      expect.objectContaining({ name: 'amount', required: false }),
      expect.objectContaining({ name: 'country', required: false }),
      expect.objectContaining({ name: 'paying', required: false }),
    ])
    for (const name of ['cheat-sheet', 'this-quarter', 'set-up'])
      expect(prompts.find((p) => p.name === name)?.arguments ?? []).toEqual([])
  })

  test('which-card names the tool and the store, with or without an amount', async () => {
    const client = await connect(await walletCopy())
    const plain = promptText(
      await client.getPrompt({
        name: 'which-card',
        arguments: { store: 'Whole Foods' },
      }),
    )
    expect(plain).toMatch(/^Which credit card should I use at Whole Foods\?/)
    expect(plain).toContain(
      'best_card_for_purchase with merchant "Whole Foods".',
    )
    expect(plain).not.toMatch(/amount/)
    expect(plain).toMatch(/paying abroad .* pass `country`/)
    expect(plain).toContain('Pass `country` for purchases in port')
    for (const guidance of [plain, CountryInput.description]) {
      expect(guidance).toContain(
        'where the line processes the charge, when known',
      )
      expect(guidance).toContain('Even a dollar charge processed abroad')
    }

    const priced = promptText(
      await client.getPrompt({
        name: 'which-card',
        arguments: { store: 'Costco', amount: '120', country: 'France' },
      }),
    )
    expect(priced).toMatch(
      /^Which credit card should I use at Costco for \$120 in France\?/,
    )
    expect(priced).toContain('merchant "Costco", amount "120"')
    expect(priced).toContain('country as the two-letter code for "France"')
    expect(priced).not.toMatch(/paying abroad/)
  })

  test('no prompt asks for card numbers or restates a rate', async () => {
    for (const saving of [
      'file',
      'account',
    ] as const satisfies WalletSaving['savedWallets'][]) {
      const client =
        saving === 'file'
          ? await connect(await walletCopy())
          : await serve({
              savedWallets: 'account',
              store: new JsonWalletStore(
                catalog,
                memoryBackend(),
                'your saved wallet',
              ),
            })
      for (const name of PROMPTS) {
        const got = promptText(
          await client.getPrompt({
            name,
            arguments: name === 'which-card' ? { store: 'Target' } : {},
          }),
        )
        expect(got, name).not.toMatch(/\d+(\.\d+)?(%|x\b| points)/)
        expect(got, name).not.toMatch(/(give|tell|send) me .*card numbers/i)
      }
    }
  })

  test('set-up and this-quarter say which wallet they use', async () => {
    const local = await connect(await walletCopy())
    const hosted = await serve({
      savedWallets: 'account',
      store: new JsonWalletStore(catalog, memoryBackend(), 'your saved wallet'),
    })
    const get = async (client: Client, name: string) =>
      promptText(await client.getPrompt({ name, arguments: {} }))
    expect(await get(local, 'set-up')).toMatch(/wallet file on this computer/)
    expect(await get(local, 'set-up')).not.toMatch(/recovery code/)
    expect(await get(hosted, 'set-up')).toMatch(/hosted earnrate wallet/)
    expect(await get(hosted, 'set-up')).toMatch(
      /Never ask for the recovery code/,
    )
    expect(await get(hosted, 'this-quarter')).toMatch(
      /list_wallet.*without pressing the user/s,
    )
  })

  test('an unknown prompt or a missing store fails cleanly', async () => {
    const client = await connect(await walletCopy())
    await expect(
      client.getPrompt({ name: 'best-card', arguments: {} }),
    ).rejects.toThrow(/best-card/)
    await expect(
      client.getPrompt({ name: 'which-card', arguments: {} }),
    ).rejects.toThrow(/store/)
  })

  test('the hosted server lists the same prompts', async () => {
    const hosted = await serve({
      savedWallets: 'account',
      store: new JsonWalletStore(catalog, memoryBackend(), 'your saved wallet'),
    })
    const local = await connect(await walletCopy())
    const names = async (client: Client) =>
      (await client.listPrompts()).prompts.map((p) => [
        p.name,
        p.arguments?.map((a) => a.name) ?? [],
      ])
    expect(await names(hosted)).toEqual(await names(local))
  })

  test("the Claude Desktop bundle's manifest lists the same prompts", async () => {
    const manifest = JSON.parse(
      await readFile(path.join(ROOT, 'mcpb', 'manifest.json'), 'utf8'),
    ) as { prompts: { name: string; arguments?: string[] }[] }
    const client = await connect(await walletCopy())
    const { prompts } = await client.listPrompts()
    expect(manifest.prompts.map((p) => [p.name, p.arguments ?? []])).toEqual(
      prompts.map((p) => [p.name, p.arguments?.map((a) => a.name) ?? []]),
    )
  })
})

describe('category from the caller', () => {
  test('an unknown merchant uses it, labeled and at medium confidence', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: "Lucky's Market",
        amount: 60,
        category: 'grocery.supermarket',
      },
    })
    const rec = result.structuredContent as Recommendation
    expect(rec.merchant).toMatchObject({
      source: 'caller',
      category: 'grocery.supermarket',
    })
    expect(rec.decision).toMatchObject({
      cardId: 'amex-blue-cash-preferred',
      confidence: 'medium',
    })
    expect(rec.warnings).toContain(
      `earnrate doesn't know "Lucky's Market", so it's treated as a supermarket here; your statement shows how it really counts.`,
    )
  })

  test('a merchant earnrate knows ignores it', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'resolve_merchant',
      arguments: { merchant: 'Costco', category: 'dining' },
    })
    expect(result.structuredContent).toMatchObject({
      source: 'override',
      category: 'warehouse_club',
    })
  })

  test('only real category ids are accepted, and the tool lists them', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: "Lucky's Market", category: 'groceries' },
    })
    expect(result.isError).toBe(true)
    const { tools } = await client.listTools()
    const best = tools.find((t) => t.name === 'best_card_for_purchase')
    expect(JSON.stringify(best?.inputSchema)).toMatch(
      /grocery\.supermarket \(Supermarkets\)/,
    )
  })

  test('it comes before the paid Claude fallback', async () => {
    const calls: string[] = []
    const llm = createLlmSession({
      classifier: (merchant) => {
        calls.push(merchant)
        return Promise.reject(new Error('should not be called'))
      },
      cache: memoryCache(),
      maxCalls: 5,
      today: () => TODAY,
    })
    const client = await connect(await walletCopy(), llm)
    await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: "Lucky's Market",
        category: 'grocery.supermarket',
      },
    })
    expect(calls).toEqual([])
  })
})

test("the local server logs stores it doesn't recognize, and only those", async () => {
  const notes: string[] = []
  const client = await serve(
    {
      savedWallets: 'file',
      store: new FileWalletStore(catalog, await walletCopy()),
    },
    null,
    {
      note: (name, category) => {
        notes.push(`${name}|${String(category)}`)
        return Promise.resolve()
      },
    },
  )
  for (const merchant of ['Tacos El Gordo', 'Costco', 'a restaurant'])
    await client.callTool({ name: 'resolve_merchant', arguments: { merchant } })
  await client.callTool({
    name: 'best_card_for_purchase',
    arguments: { merchant: "Joe's Diner", category: 'dining' },
  })
  expect(notes).toEqual(['Tacos El Gordo|null', "Joe's Diner|dining"])
})

describe('category words', () => {
  test('ignore leading and trailing filler, and accept singular forms', async () => {
    const client = await connect(await walletCopy())
    const category = async (merchant: string) =>
      (
        (
          await client.callTool({
            name: 'resolve_merchant',
            arguments: { merchant },
          })
        ).structuredContent as { category: string; source: string }
      ).category
    expect(await category('a restaurant')).toBe('dining')
    expect(await category('the grocery store')).toBe('grocery.supermarket')
    expect(await category('a gas station near me')).toBe('gas')
    expect(await category('a drugstore')).toBe('drugstore')
    expect(
      (
        (
          await client.callTool({
            name: 'resolve_merchant',
            arguments: { merchant: 'The Home Depot' },
          })
        ).structuredContent as { resolvedName: string }
      ).resolvedName,
    ).toBe('The Home Depot')
  })

  test('work like stores in best_card_for_purchase', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'restaurants', amount: 50 },
    })
    const rec = result.structuredContent as Recommendation
    expect(rec.merchant).toMatchObject({
      source: 'category',
      category: 'dining',
    })
    expect(rec.decision).toMatchObject({
      cardId: 'amex-gold',
      confidence: 'high',
    })
    expect(text(result)).not.toMatch(/doesn't recognize/)
  })

  test('sending money is recorded only once its kind is given', async () => {
    const client = await connect(await walletCopy())
    const record = async (more: Record<string, string>) =>
      client.callTool({
        name: 'record_purchase',
        arguments: {
          merchant: 'venmo',
          cardId: 'amex-gold',
          amount: 50,
          ...more,
        },
      })
    const plain = await record({})
    expect(plain.isError).toBe(true)
    expect(text(plain)).toContain('Nothing was recorded.')
    expect((await record({ category: 'dining' })).isError).not.toBe(true)
  })

  test.each(['venmo', 'casino', 'fanatics sportsbook'])(
    '%s counts toward an open bonus once its kind is given',
    async (merchant) => {
      const client = await connect(await walletCopy())
      const id = 'chase-sapphire-preferred'
      await client.callTool({
        name: 'update_card',
        arguments: { cardId: id, bonus: { opened: '2026-10-01', spent: 0 } },
      })
      const result = await client.callTool({
        name: 'record_purchase',
        arguments: { merchant, cardId: id, amount: 50, category: 'other' },
      })
      expect(result.structuredContent).toMatchObject({
        recorded: true,
        bonus: { after: 50 },
      })
    },
  )

  test('work like stores in best_cards_for', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'best_cards_for',
      arguments: { merchant: 'groceries' },
    })
    expect(result.structuredContent).toMatchObject({
      merchant: { source: 'category', category: 'grocery.supermarket' },
    })
  })

  test('give way to a different category from the caller', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'resolve_merchant',
      arguments: { merchant: 'restaurants', category: 'grocery.supermarket' },
    })
    expect(result.structuredContent).toMatchObject({
      input: 'restaurants',
      resolvedName: 'Supermarkets',
      source: 'category',
      category: 'grocery.supermarket',
    })
  })

  test('best_cards_for uses the caller category for an unknown merchant', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'best_cards_for',
      arguments: {
        merchant: "Lucky's Market",
        category: 'grocery.supermarket',
      },
    })
    expect(result.structuredContent).toMatchObject({
      merchant: { source: 'caller', category: 'grocery.supermarket' },
    })
  })
})

describe('record_purchase', () => {
  test('golden #16 end to end: recording $6,000 flips the next pick', async () => {
    const file = await walletCopy()
    const client = await connect(file)
    const ask = async () =>
      (
        (
          await client.callTool({
            name: 'best_card_for_purchase',
            arguments: { merchant: 'Whole Foods', channel: 'in_store' },
          })
        ).structuredContent as Recommendation
      ).decision?.cardId

    expect(await ask()).toBe('amex-blue-cash-preferred')
    const recorded = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'amex-blue-cash-preferred',
        merchant: 'Whole Foods',
        amount: 6000,
        channel: 'in_store',
      },
    })
    expect(recorded.structuredContent).toMatchObject({
      recorded: true,
      booking: { capKey: 'us-supermarkets', before: 0, after: 6000 },
    })
    expect(text(recorded)).toMatch(
      /\$0 → \$6,000 of \$6,000 for 2026, \$0 left/,
    )
    expect(await ask()).toBe('chase-prime-visa')
  })

  test('changes only the cap_usage lines of the wallet file', async () => {
    const file = await walletCopy()
    const before = await readFile(file, 'utf8')
    const client = await connect(file)
    for (const amount of [50, 25.5]) {
      await client.callTool({
        name: 'record_purchase',
        arguments: {
          cardId: 'amex-blue-cash-preferred',
          merchant: 'Whole Foods',
          amount,
        },
      })
    }
    const after = await readFile(file, 'utf8')
    const added = after
      .split('\n')
      .filter((l) => !before.split('\n').includes(l))
    expect(added).toEqual([
      '    cap_usage:',
      '      us-supermarkets: { period: "2026", spent: 75.5 }',
    ])
    expect(after.replace(added.map((l) => `${l}\n`).join(''), '')).toBe(before)
  })

  test('adds to an existing cap_usage map and keeps comments', async () => {
    const yaml = [
      '# my cards',
      'cards:',
      '  - id: usbank-cash-plus # the U.S. Bank one',
      '    chosen:',
      '      period: 2026-Q4',
      '      picks:',
      '        five-percent: [tv-internet-streaming, movie-theaters]',
      '        two-percent: [gas-ev-charging]',
      '    cap_usage:',
      '      five-percent-combined: { period: 2026-Q3, spent: 1999 } # last quarter',
      '  - id: amex-blue-cash-preferred',
      '    cap_usage:',
      '      us-supermarkets: { period: "2026", spent: 100 }',
      '',
    ].join('\n')
    const file = await walletCopy(yaml)
    const client = await connect(file)
    await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'usbank-cash-plus',
        merchant: 'Comcast',
        amount: 120,
      },
    })
    await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'amex-blue-cash-preferred',
        merchant: 'Whole Foods',
        amount: 20,
      },
    })
    expect(await readFile(file, 'utf8')).toBe(
      yaml
        .replace(
          '{ period: 2026-Q3, spent: 1999 } # last quarter',
          '{ period: 2026-Q4, spent: 120 } # last quarter',
        )
        .replace('spent: 100 }', 'spent: 120 }'),
    )
  })

  test('purchases recorded at the same time are all counted', async () => {
    const file = await walletCopy()
    const client = await connect(file)
    await Promise.all(
      [10, 20, 30, 40].map((amount) =>
        client.callTool({
          name: 'record_purchase',
          arguments: {
            cardId: 'amex-blue-cash-preferred',
            merchant: 'Whole Foods',
            amount,
          },
        }),
      ),
    )
    expect(await readFile(file, 'utf8')).toMatch(
      /us-supermarkets: \{ period: "2026", spent: 100 \}/,
    )
  })

  test('a purchase with no cap is acknowledged and nothing is written', async () => {
    const file = await walletCopy()
    const before = await readFile(file, 'utf8')
    const client = await connect(file)
    const result = await client.callTool({
      name: 'record_purchase',
      arguments: { cardId: 'sofi-unlimited-2', merchant: 'Target', amount: 40 },
    })
    expect(result.structuredContent).toMatchObject({ recorded: false })
    expect(await readFile(file, 'utf8')).toBe(before)
  })

  test('an unknown card is a tool error that lists the real ones', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'chase-sapphire-reserve',
        merchant: 'Delta',
        amount: 300,
      },
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toMatch(/isn't in the wallet\. Cards: amex-gold/)
  })
})

describe('Claude fallback through the server', () => {
  test('uses the shared session and marks tools as reaching outside', async () => {
    const calls: string[] = []
    const classifier: Classifier = (merchant) => {
      calls.push(merchant)
      return Promise.resolve({
        category: 'dining',
        likelyMcc: 5812,
        mayCodeAs: [],
        confidence: 'medium',
        rationale: 'A restaurant.',
        model: 'fake-model',
      })
    }
    const llm = createLlmSession({
      classifier,
      cache: memoryCache(),
      maxCalls: 1,
      today: () => TODAY,
    })
    const client = await connect(await walletCopy(), llm)
    const { tools } = await client.listTools()
    expect(
      tools.find((t) => t.name === 'best_card_for_purchase')?.annotations,
    ).toMatchObject({ openWorldHint: true })

    const first = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Bestia' },
    })
    expect((first.structuredContent as Recommendation).merchant.source).toBe(
      'llm',
    )
    const second = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Tiny Bookshop' },
    })
    expect(calls).toEqual(['Bestia'])
    expect(
      (second.structuredContent as Recommendation).warnings.join(' '),
    ).toMatch(/already made 1 calls/)
  })
})

test('the stdio server answers a real client', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'src/mcp/bin.ts')],
    env: {
      ...process.env,
      EARNRATE_MISSED_MERCHANTS: 'off',
      [WALLET_ENV_VAR]: EXAMPLE_WALLET,
    },
  })
  const client = new Client({ name: 'earnrate-stdio-test', version: '0.0.0' })
  await client.connect(transport)
  cleanups.push(() => client.close())
  const result = await client.callTool({
    name: 'best_card_for_purchase',
    arguments: { merchant: 'netflix' },
  })
  expect((result.structuredContent as Recommendation).decision?.cardId).toBe(
    'amex-blue-cash-preferred',
  )
})

describe('welcome bonuses', () => {
  const BONUS_WALLET = `cards:
  - id: amex-blue-cash-preferred
  - id: chase-sapphire-preferred
    checkout_label: Sapphire Preferred
    bonus: { opened: 2026-10-01, spend: 4000, by: 2026-12-31, points: 75000, spent: 500 }
`

  test('record_purchase counts toward an open bonus', async () => {
    const file = await walletCopy(BONUS_WALLET)
    const client = await connect(file)
    const result = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'chase-sapphire-preferred',
        merchant: 'Etsy',
        amount: 250,
        date: TODAY,
      },
    })
    expect(result.structuredContent).toMatchObject({
      recorded: true,
      booking: null,
      bonus: { before: 500, after: 750, spend: 4000 },
    })
    expect(text(result)).toMatch(
      /\$750 of \$4,000 spent, \$3,250 to go by Dec 31, 2026/,
    )
    expect(await readFile(file, 'utf8')).toMatch(/spent: 750 \}/)
  })

  test('best_card_for_purchase and list_wallet report it', async () => {
    const client = await connect(await walletCopy(BONUS_WALLET))
    const best = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Whole Foods', amount: 80 },
    })
    expect((best.structuredContent as Recommendation).bonus).toMatchObject({
      cardId: 'chase-sapphire-preferred',
      remaining: 3500,
    })
    const listed = await client.callTool({ name: 'list_wallet', arguments: {} })
    const summary = listed.structuredContent as WalletSummary
    expect(
      summary.cards.find((c) => c.cardId === 'chase-sapphire-preferred')?.bonus,
    ).toMatchObject({ state: 'open', remaining: 3500, value: 750 })
  })

  const named = async (
    wallet: string,
    merchant: string,
    ids: string[],
    date?: string,
  ) => {
    const file = await walletCopy(wallet)
    const client = await connect(file)
    const result = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant, date, cards: ids.map((cardId) => ({ cardId })) },
    })
    expect(await readFile(file, 'utf8')).toBe(wallet)
    return { result, rec: result.structuredContent as Recommendation }
  }
  const BOTH = ['amex-blue-cash-preferred', 'chase-sapphire-preferred']
  const LINE =
    "Your saved wallet has a welcome bonus in progress on Sapphire Preferred ($3,500 more by Dec 31, 2026), which this pick doesn't count."

  test('naming the cards picks by rate and mentions the saved bonus in one line', async () => {
    const { result, rec } = await named(BONUS_WALLET, 'Whole Foods', BOTH)
    expect(rec.bonus).toBeNull()
    expect(rec.ranked[0]?.cardId).toBe('amex-blue-cash-preferred')
    expect(rec.notes.filter((n) => /welcome bonus/.test(n))).toEqual([LINE])
    expect(text(result).split(LINE)).toHaveLength(2)
  })

  test('a named card that is the pick anyway still has its saved bonus mentioned', async () => {
    const { rec } = await named(BONUS_WALLET, 'Chipotle', BOTH)
    expect(rec.ranked[0]?.cardId).toBe('chase-sapphire-preferred')
    expect(rec.notes).toContain(
      'Your saved Sapphire Preferred has a welcome bonus in progress ($3,500 more by Dec 31, 2026).',
    )
  })

  test.each([
    ['the card with the bonus is not named', BONUS_WALLET, BOTH.slice(0, 1)],
    [
      'the bonus is met',
      BONUS_WALLET.replace('spent: 500', 'spent: 4000'),
      BOTH,
    ],
    [
      'its window is over',
      BONUS_WALLET.replace('2026-12-31', '2026-10-02'),
      BOTH,
    ],
    ['nothing is saved', 'cards: []\n', BOTH],
  ])('no line when %s', async (_, wallet, ids) => {
    const { result, rec } = await named(wallet, 'Whole Foods', ids)
    expect(rec.decision).not.toBeNull()
    expect(text(result)).not.toMatch(/welcome bonus/)
  })

  test.each([
    [
      'before today, inside a window that has ended since',
      BONUS_WALLET.replace('2026-12-31', '2026-10-20'),
      '2026-10-15',
    ],
    [
      'after the day a card not opened yet will open',
      BONUS_WALLET.replace(/opened: [\d-]+/, 'opened: 2026-11-10'),
      '2026-11-15',
    ],
  ])('no line for a purchase dated %s', async (_, wallet, date) => {
    const { result, rec } = await named(wallet, 'Whole Foods', BOTH, date)
    expect(rec.decision).not.toBeNull()
    expect(text(result)).not.toMatch(/welcome bonus/)
  })

  test.each(['2026-10-15', '2026-11-15'])(
    'the line stays for a purchase dated %s in a window open today',
    async (date) => {
      const { rec } = await named(BONUS_WALLET, 'Whole Foods', BOTH, date)
      expect(rec.notes).toContain(LINE)
    },
  )
})

test('list_wallet handles a monthly cap', async () => {
  const client = await connect(
    await walletCopy('cards:\n  - id: citi-custom-cash\n'),
  )
  const listed = await client.callTool({ name: 'list_wallet', arguments: {} })
  expect(listed.isError).toBeFalsy()
  expect(
    (listed.structuredContent as WalletSummary).cards[0]?.caps[0]?.period,
  ).toBe('month')
})

describe('skipped issuers', () => {
  test('set_memberships saves them, list_wallet shows them, and compare_welcome_offers leaves them out', async () => {
    const file = await walletCopy('cards:\n  - id: citi-double-cash\n')
    const client = await connect(file)
    const set = await client.callTool({
      name: 'set_memberships',
      arguments: { skippedIssuers: ['chase'] },
    })
    expect(set.isError).toBeFalsy()
    expect(JSON.stringify(set.content)).toMatch(
      /Next-card answers now leave out Chase\./,
    )
    const listed = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect((listed.structuredContent as WalletSummary).skippedIssuers).toEqual([
      { id: 'chase', name: 'Chase' },
    ])
    const offers = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: {},
    })
    const ids = (
      offers.structuredContent as { offers: { issuer: string }[] }
    ).offers.map((o) => o.issuer)
    expect(ids).not.toContain('chase')
    const once = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: { skippedIssuers: [] },
    })
    expect(
      (once.structuredContent as { offers: { issuer: string }[] }).offers.some(
        (o) => o.issuer === 'chase',
      ),
    ).toBe(true)
    const neither = await client.callTool({
      name: 'set_memberships',
      arguments: {},
    })
    expect(neither.isError).toBe(true)
  })

  test('the hosted store keeps them', async () => {
    const store = new JsonWalletStore(
      catalog,
      memoryBackend(),
      'your saved wallet',
    )
    const done = await store.setSkippedIssuers(['amex', 'amex'])
    expect(done.ok && done.wallet.skipped_issuers).toEqual(['amex'])
    expect((await store.load())?.skipped_issuers).toEqual(['amex'])
    const cleared = await store.setSkippedIssuers([])
    expect(cleared.ok && cleared.wallet.skipped_issuers).toBeUndefined()
  })
})

describe('search_cards: is the annual fee worth it', () => {
  type Found = {
    detailed: boolean
    cards: {
      id: string
      earning: string[] | null
      feeWorth: FeeCheckAnswer | null
      worth: CardWorthAnswer | null
    }[]
  }
  const search = async (wallet: string, query?: string) => {
    const client = await connect(wallet)
    const found = await client.callTool({
      name: 'search_cards',
      arguments: query === undefined ? {} : { query },
    })
    expect(found.isError, text(found)).toBeFalsy()
    return { text: text(found), result: found.structuredContent as Found }
  }
  const gold = (r: Found) => r.cards.find((c) => c.id === 'amex-gold')
  const card = (id: string) => {
    const c = catalog.cards.find((x) => x.id === id)
    if (!c) throw new Error(id)
    return c
  }

  test("a fee card's rates and the card page's fee section", async () => {
    const file = await walletCopy()
    const { text: answer, result } = await search(file, 'amex gold')
    const basis = feeCheckBasis(catalog, card('amex-gold'), TODAY, {
      wallet: await loadWallet(file),
    })
    if (basis === null) throw new Error('no fee section')
    const v = feeCheckView(basis)
    const found = gold(result)
    expect(found?.earning?.join('; ')).toMatch(/4x .* at restaurants/)
    expect(found?.feeWorth).toMatchObject({
      annualFee: 325,
      headline: v.headline,
      result: v.result,
      kind: v.kind,
      pointValueToCover: v.pointValue,
      notCounted: v.notCounted,
    })
    expect(answer).toContain('    earns: ')
    expect(answer).toContain(`is the fee worth it? ${v.sentence}`)
    expect(answer).toMatch(
      /is the fee worth it\? At typical spending the Amex Gold covers \$\d+ of its \$325 fee next to your other cards, \$\d+ short, not counting its credits yet\./,
    )
  }, 30_000)

  test('a no-fee card they hold gets its rates but no fee line', async () => {
    const { text: answer, result } = await search(
      await walletCopy(),
      'double cash',
    )
    const [found] = result.cards
    expect(found?.earning?.length).toBeGreaterThan(0)
    expect(found?.feeWorth).toBeNull()
    expect(answer).not.toMatch(/fee worth it/)
  }, 30_000)

  test('the saved point values count', async () => {
    const { text: answer, result } = await search(
      await walletCopy('valuations:\n  MR: 2\ncards: []\n'),
      'amex gold',
    )
    const usual = await search(await walletCopy('cards: []\n'), 'amex gold')
    expect(gold(result)?.worth?.twoYears).toBeGreaterThan(
      gold(usual.result)?.worth?.twoYears ?? Infinity,
    )
    expect(answer).toContain(
      'point value: Amex Membership Rewards (MR) at 2¢ (your saved value)',
    )
  }, 30_000)

  test('a search that finds many cards leaves the details out', async () => {
    const { text: answer, result } = await search(await walletCopy())
    expect(result.detailed).toBe(false)
    expect(result.cards.every((c) => c.feeWorth === null)).toBe(true)
    expect(answer).toContain(DETAILS_LEFT_OUT)
    expect(answer).toMatch(
      /\n\nTo see a card's earning rates and whether its annual fee is worth it, search for it by name: those show when a search finds 3 cards or fewer\.$/,
    )
  })
})

describe('card history on a hosted wallet', () => {
  test('import_wallet asks before replacing a wallet that holds only card history', async () => {
    const client = await serve({
      savedWallets: 'account',
      store: new JsonWalletStore(catalog, memoryBackend(), 'your saved wallet'),
    })
    await client.callTool({
      name: 'set_card_history',
      arguments: { pastCards: [{ cardId: 'chase-sapphire-preferred' }] },
    })
    const over = { yaml: 'cards:\n  - id: amex-gold\n' }
    const refused = await client.callTool({
      name: 'import_wallet',
      arguments: over,
    })
    expect(refused.isError).toBe(true)
    expect(text(refused)).toMatch(
      /replace what's saved: a card history of 1 card \(Chase Sapphire Preferred\)\./,
    )
    const replaced = await client.callTool({
      name: 'import_wallet',
      arguments: { ...over, replace: true },
    })
    expect(text(replaced)).toMatch(/^Replaced what was saved/)
  })

  test('set_card_history keeps a card held now and says offers treat it as held', async () => {
    const client = await serve({
      savedWallets: 'account',
      store: new JsonWalletStore(catalog, memoryBackend(), 'your saved wallet'),
    })
    await client.callTool({
      name: 'add_card',
      arguments: { cardId: 'amex-gold' },
    })
    const set = await client.callTool({
      name: 'set_card_history',
      arguments: {
        pastCards: [{ cardId: 'amex-gold' }, { cardId: 'citi-double-cash' }],
      },
    })
    expect(set.isError, text(set)).toBeFalsy()
    expect(text(set).split('\n')[1]).toBe(
      'American Express Gold Card is in your wallet now, so offer answers treat it as held.',
    )
    const other = await client.callTool({
      name: 'set_card_history',
      arguments: { pastCards: [{ cardId: 'citi-double-cash' }] },
    })
    expect(text(other)).not.toMatch(/in your wallet now/)
  })

  test('set_card_history keeps the month a tracked bonus was met', async () => {
    const backend = memoryBackend()
    const client = await serve({
      savedWallets: 'account',
      store: new JsonWalletStore(catalog, backend, 'your saved wallet'),
    })
    const set = await client.callTool({
      name: 'set_card_history',
      arguments: {
        pastCards: [
          {
            cardId: 'capital-one-savor',
            opened: '2024-02',
            bonusMet: '2024-03',
          },
        ],
      },
    })
    expect(set.isError, text(set)).toBeFalsy()
    const saved = JSON.parse((await backend.read()) ?? '{}') as {
      past_cards?: unknown
    }
    expect(saved.past_cards).toEqual([
      { id: 'capital-one-savor', opened: '2024-02', bonus_met: '2024-03' },
    ])
  })
})
