import { Client } from '@modelcontextprotocol/client'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { JsonWalletStore } from '../src/data/store.ts'
import type { CheatSheet } from '../src/engine/cheat-sheet.ts'
import type { Recommendation } from '../src/engine/types.ts'
import type { WalletSummary } from '../src/engine/wallet-summary.ts'
import {
  ANSWER_TOOLS,
  SAVED_WALLET_TOOLS,
  type WalletSaving,
} from '../src/mcp/server.ts'
import { walletApi } from '../src/mcp/wallet-api.ts'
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

describe('wallet setup', () => {
  async function missingWallet(): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-mcp-'))
    return path.join(dir, 'earnrate', 'wallet.yaml')
  }

  test('the server tells agents how to set up a wallet', async () => {
    const client = await connect(await walletCopy())
    expect(client.getInstructions()).toMatch(/search_cards.*add_card/s)
  })

  test('the server tells an agent about to pay with a card to pick it first', async () => {
    const client = await connect(await walletCopy())
    const first = client.getInstructions()?.split('\n\n')[0] ?? ''
    expect(first).toContain(
      "Before paying with one of the user's cards, call best_card_for_purchase",
    )
    expect(first).toContain('never pays')
  })

  test('the server says earnrate gives information, not professional advice', async () => {
    const client = await connect(await walletCopy())
    expect(client.getInstructions()).toContain(
      'earnrate gives information about card terms, not financial, credit or other professional advice.',
    )
  })

  test('welcome offer notes say once that applying can affect a credit score', async () => {
    const client = await connect(await missingWallet())
    const result = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: {},
    })
    const notes = (result.structuredContent as { notes: string[] }).notes
    expect(
      notes.filter((n) =>
        n.includes(
          'Applying can affect your credit score, and approval is up to the bank.',
        ),
      ),
    ).toHaveLength(1)
  })

  test('the every-card cheat sheet takes catalog filters', async () => {
    const client = await connect(await missingWallet())
    const sheet = await client.callTool({
      name: 'cheat_sheet',
      arguments: { noAnnualFee: true },
    })
    const rows = (sheet.structuredContent as CheatSheet).rows
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      if (row.cardId === null) continue
      const card = catalog.cards.find((c) => c.id === row.cardId)
      expect(card?.annual_fee ?? 0).toBe(0)
    }
  })

  test('every-card answers keep the lines the command line prints', async () => {
    const client = await connect(await missingWallet())
    const costco = await client.callTool({
      name: 'best_cards_for',
      arguments: { merchant: 'Costco' },
    })
    expect(text(costco)).toMatch(
      /^Costco takes only Visa in-store\. \d+ cards left out\.$/m,
    )
    const sheet = await client.callTool({ name: 'cheat_sheet', arguments: {} })
    const { notes } = sheet.structuredContent as CheatSheet
    expect(notes).toHaveLength(2)
    expect(notes[0]).toMatch(
      /aren't counted: this ranks each card by what it earns however you pay\.$/,
    )
    expect(notes[1]).toMatch(/covers every card earnrate knows/)
    expect(text(sheet)).not.toMatch(/complete answer/)
    for (const note of notes) expect(text(sheet)).toContain(note)
  })

  test("answers about a kind of travel count each card's travel site, with its reminder and the booked-direct card", async () => {
    type Entry = {
      cardId: string
      through?: { site: string }
      reminder?: string
      conditions: string[]
    }
    type Explored = { ranked: Entry[]; notes?: string[] }
    const client = await connect(await missingWallet())
    const hotels = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'hotels' },
    })
    const all = (hotels.structuredContent as { allCards: Explored }).allCards
    const top = all.ranked[0]
    expect(top?.through?.site).toBeTruthy()
    expect(top?.reminder).toMatch(/^Only for .+ booked through /)
    expect(top?.conditions).toContain(top?.reminder)
    expect(text(hotels)).toContain(top?.reminder)
    const direct = all.notes?.find((n) => n.startsWith('Booked direct'))
    expect(direct).toBeTruthy()
    expect(text(hotels)).toContain(direct)

    const flights = await client.callTool({
      name: 'best_cards_for',
      arguments: { category: 'travel.flights' },
    })
    const explored = flights.structuredContent as Explored
    expect(explored.ranked[0]?.reminder).toBeTruthy()
    for (const note of explored.notes ?? [])
      expect(text(flights)).toContain(note)

    const marriott = await client.callTool({
      name: 'best_cards_for',
      arguments: { merchant: 'Marriott' },
    })
    const brand = marriott.structuredContent as Explored
    expect(brand.ranked.every((e) => e.through === undefined)).toBe(true)
    const instead = brand.notes?.find((n) => / instead, /.test(n))
    expect(instead).toMatch(/^(Booked|Prepaid) through .+ instead, /)
    expect(text(marriott)).toContain(instead)

    const sim = await client.callTool({
      name: 'simulate_spending',
      arguments: {},
    })
    type Line = {
      label: string
      cards: string[]
      through?: { cardId: string; site: string }[]
    }
    const { pairs } = sim.structuredContent as { pairs: { lines: Line[] }[] }
    const sited = pairs
      .flatMap((p) => p.lines)
      .flatMap((l) =>
        (l.through ?? [])
          .filter((t) => t.cardId === l.cards[0])
          .map((t) => ({ ...l, site: t.site })),
      )
    expect(sited.length).toBeGreaterThan(0)
    for (const l of sited) {
      expect(['Flights', 'Hotels']).toContain(l.label)
      expect(text(sim)).toContain(`${l.label} (through ${l.site})`)
    }
  })

  test('a card that needs a membership is named after the ranking, unless the user has it or holds the card', async () => {
    type Ranked = { cardId: string }[]
    const ids = (r: Awaited<ReturnType<Client['callTool']>>) =>
      (r.structuredContent as { ranked: Ranked }).ranked.map((e) => e.cardId)
    const none = await connect(await missingWallet())
    const casual = await none.callTool({
      name: 'best_cards_for',
      arguments: { category: 'grocery.supermarket' },
    })
    expect(ids(casual)).not.toContain('verizon-visa-card')
    expect(text(casual)).toContain(
      'With a Verizon wireless or Fios account, Verizon Visa Card earns 4%.',
    )
    expect(
      (casual.structuredContent as { membersOnly: Ranked }).membersOnly.map(
        (e) => e.cardId,
      ),
    ).toContain('verizon-visa-card')
    const member = await none.callTool({
      name: 'best_cards_for',
      arguments: {
        category: 'grocery.supermarket',
        memberships: ['verizon-account'],
      },
    })
    expect(ids(member)).toContain('verizon-visa-card')
    expect(text(member)).not.toMatch(/With a Verizon/)
    const sim = await none.callTool({
      name: 'simulate_spending',
      arguments: {},
    })
    const singles = (
      sim.structuredContent as { singles: { cards: Ranked }[] }
    ).singles.map((s) => s.cards[0]?.cardId)
    expect(singles).not.toContain('verizon-visa-card')
    expect(text(sim)).toMatch(
      /With a Verizon wireless or Fios account, Verizon Visa Card earns \$\d+ a year\./,
    )
    const sheet = await none.callTool({ name: 'cheat_sheet', arguments: {} })
    expect((sheet.structuredContent as CheatSheet).membersOnly).toContain(
      "With a Sam's Club membership, Sam's Club Mastercard earns 5% for gas.",
    )

    const holder = await connect(
      await walletCopy('version: 1\ncards:\n  - id: verizon-visa-card\n'),
    )
    const held = await holder.callTool({
      name: 'best_cards_for',
      arguments: { category: 'grocery.supermarket' },
    })
    expect(ids(held)).toContain('verizon-visa-card')
  })

  test('compares every card with no wallet at all', async () => {
    const client = await connect(await missingWallet())
    const best = await client.callTool({
      name: 'best_cards_for',
      arguments: { category: 'grocery.supermarket' },
    })
    expect(best.isError).toBeFalsy()
    const ranked = (best.structuredContent as { ranked: { cardId: string }[] })
      .ranked
    expect(ranked[0]?.cardId).toBe('amex-blue-cash-preferred')
    expect(ranked).toHaveLength(10)
    expect(text(best)).toMatch(/^Best cards for supermarkets\n/)

    const sim = await client.callTool({
      name: 'simulate_spending',
      arguments: {
        spending: [
          { category: 'grocery.supermarket', monthly: 700 },
          { merchant: 'Amazon', monthly: 100 },
        ],
        noAnnualFee: true,
      },
    })
    expect(sim.isError).toBeFalsy()
    const { singles, pairs } = sim.structuredContent as {
      singles: { annualFees: number }[]
      pairs: unknown[]
    }
    expect(singles.every((s) => s.annualFees === 0)).toBe(true)
    expect(pairs.length).toBeGreaterThan(0)

    const withWallet = await client.callTool({
      name: 'simulate_spending',
      arguments: {
        spending: [{ category: 'dining', monthly: 300 }],
        compareToWallet: true,
      },
    })
    expect(withWallet.isError).toBeFalsy()
    expect(text(withWallet)).toMatch(
      /No cards are saved or named.*Best single cards/is,
    )
  })

  test('cheat_sheet answers from the wallet', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({ name: 'cheat_sheet', arguments: {} })
    expect(result.isError).toBeFalsy()
    const { rows } = result.structuredContent as {
      rows: { label: string; cardId: string | null }[]
    }
    expect(rows.find((r) => r.label === 'Groceries')?.cardId).toBe(
      'amex-blue-cash-preferred',
    )
    expect(text(result)).toMatch(
      /^From the wallet file on this computer.*\nYour cheat sheet for Q4 2026/,
    )
  })

  test('simulate_spending against the wallet ranks additions', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'simulate_spending',
      arguments: {
        spending: [
          { category: 'dining', monthly: 400 },
          { category: 'other', monthly: 1000 },
          { category: 'phone', monthly: 150 },
        ],
        compareToWallet: true,
      },
    })
    expect(result.isError).toBeFalsy()
    const { current, additions } = result.structuredContent as {
      current: { rewards: number }
      additions: { gain: number }[]
    }
    expect(current.rewards).toBeGreaterThan(0)
    expect(additions.length).toBeGreaterThan(0)
    expect(text(result)).toMatch(
      /^From the wallet file on this computer.*\nYour wallet earns about/,
    )
  })

  test('nothing entered: read tools answer from every card', async () => {
    const client = await connect(await missingWallet())
    const best = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Whole Foods' },
    })
    expect(best.isError).toBeFalsy()
    const answer = best.structuredContent as {
      decision: unknown
      allCards: { ranked: { cardId: string }[] } | null
    }
    expect(answer.decision).toBeNull()
    expect(answer.allCards?.ranked[0]?.cardId).toBe('amex-blue-cash-preferred')
    expect(text(best)).toMatch(/^Best cards for Whole Foods Market/)

    const unknownPlace = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: "Joe's Diner", category: 'dining' },
    })
    expect(
      (
        unknownPlace.structuredContent as {
          allCards: { merchant: { category: string } }
        }
      ).allCards.merchant.category,
    ).toBe('dining')

    const taxes = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'taxes', amount: 5000 },
    })
    const owed = taxes.structuredContent as {
      categoryNote: string | null
      allCards: { categoryNote: string | null }
    }
    expect(owed.allCards.categoryNote).toMatch(
      /^After the lowest IRS card fee, 1\.75% \(\$87\.50\), .+ comes out about \$12\.50 ahead\.$/,
    )
    expect(owed.categoryNote).toBe(owed.allCards.categoryNote)
    expect(text(taxes)).toContain(owed.categoryNote ?? '-')

    const sheet = await client.callTool({ name: 'cheat_sheet', arguments: {} })
    const allSheet = sheet.structuredContent as {
      scope: string
      rows: { label: string; cardId: string | null }[]
    }
    expect(allSheet.scope).toBe('all cards')
    expect(allSheet.rows.find((r) => r.label === 'Groceries')?.cardId).toBe(
      'amex-blue-cash-preferred',
    )

    const sim = await client.callTool({
      name: 'simulate_spending',
      arguments: {},
    })
    expect(sim.isError).toBeFalsy()
    expect((sim.structuredContent as { notes: string[] }).notes[0]).toMatch(
      /typical monthly amounts/,
    )
  })

  test('cards named in the conversation answer for just those cards', async () => {
    const file = await missingWallet()
    const client = await connect(file)
    const cards = [{ cardId: 'amex-gold' }, { cardId: 'chase-prime-visa' }]
    const best = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: 'Whole Foods',
        cards,
        memberships: ['amazon-prime'],
      },
    })
    const answer = best.structuredContent as {
      decision: { cardId: string; effectiveReturnPct: number }
      allCards: unknown
    }
    expect(answer.decision.cardId).toBe('chase-prime-visa')
    expect(answer.decision.effectiveReturnPct).toBe(5)
    expect(answer.allCards).toBeNull()

    const sheet = await client.callTool({
      name: 'cheat_sheet',
      arguments: { cards },
    })
    expect((sheet.structuredContent as { scope: string }).scope).toBe('wallet')

    const sim = await client.callTool({
      name: 'simulate_spending',
      arguments: { cards },
    })
    expect(
      (sim.structuredContent as { additions: unknown[] }).additions.length,
    ).toBeGreaterThan(0)

    const bad = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Costco', cards: [{ cardId: 'not-a-card' }] },
    })
    expect(bad.isError).toBe(true)
    await expect(readFile(file, 'utf8')).rejects.toThrow()
  })

  test('MCP refuses new fixed credits and preserves one already in a wallet file', async () => {
    const cardId = 'chase-freedom-unlimited'
    const opened = '2026-09-01'
    const bonus = {
      opened,
      spent: 0,
      spend: 500,
      by: '2027-01-15',
      dollars: 100,
    }
    const yaml = `cards:
  - id: ${cardId}
    bonus:
      opened: "${opened}"
      spent: 0
      spend: 500
      by: "2027-01-15"
      dollars: 100
      statement_credit: true
`
    const store = new JsonWalletStore(
      catalog,
      memoryBackend(),
      'your saved wallet',
    )
    const hosted = await serve({ savedWallets: 'account', store })
    const add = await hosted.callTool({
      name: 'add_card',
      arguments: { cardId, bonus: { ...bonus, statementCredit: true } },
    })
    expect(add.isError).toBe(true)
    const imported = await hosted.callTool({
      name: 'import_wallet',
      arguments: { yaml, replace: true },
    })
    expect(imported.isError).toBe(true)
    expect(await store.load()).toBeNull()
    const file = await walletCopy(yaml)
    const client = await connect(file)
    const edited = await client.callTool({
      name: 'update_card',
      arguments: { cardId, bonus: { opened, spent: 25 } },
    })
    expect(edited.isError, text(edited)).toBeFalsy()
    expect(await readFile(file, 'utf8')).toContain('statement_credit: true')
  })

  test('MCP and sync accept the same personal rewards and keep progress on edits', async () => {
    const store = () =>
      new JsonWalletStore(catalog, memoryBackend(), 'your saved wallet')
    const mcp = store()
    const sync = store()
    const client = await connect(mcp)
    const api = walletApi({ catalog, store: sync, today: () => TODAY })
    const cardId = 'amex-gold'
    const opened = '2026-09-01'
    const terms = { opened, spend: 1750, by: '2027-01-15', spent: 205 }
    for (const [tool, bonus, reward] of [
      ['add_card', { ...terms, points: 32100 }, '32,100 points'],
      ['update_card', { opened, dollars: 315 }, '$315'],
      ['update_card', { opened, dollars: 4 }, '$4'],
      ['update_card', { opened, dollars: 4.5 }, '$4.50'],
    ] as const) {
      const input = { cardId, bonus }
      const reply = await client.callTool({ name: tool, arguments: input })
      expect(reply.isError, text(reply)).toBeFalsy()
      const listing = await client.callTool({
        name: 'list_wallet',
        arguments: {},
      })
      expect(text(reply)).toContain(
        '$205 spent so far toward $1,750 by Jan 15, 2027.',
      )
      expect(text(listing)).toContain('$205 of $1,750 spent, due Jan 15, 2027.')
      for (const message of [reply, listing])
        expect(text(message)).toContain(`Saved reward: ${reward}.`)
      expect((await api.change({ tool, input })).status).toBe(200)
      expect((await mcp.load())?.cards[0]?.bonus).toStrictEqual({
        ...terms,
        ...bonus,
      })
      expect(await sync.load()).toEqual(await mcp.load())
    }
    const progress = await client.callTool({
      name: 'update_card',
      arguments: { cardId, bonus: { opened, spent: 300 } },
    })
    expect(text(progress)).toContain('Saved reward: $4.50.')
    const input = { cardId, bonus: { opened, points: 5000, dollars: 50 } }
    const tool = 'update_card'
    const refused = await client.callTool({ name: tool, arguments: input })
    expect(refused.isError).toBe(true)
    expect(text(refused)).toContain('not both')
    expect((await api.change({ tool, input })).body.error).toBe(text(refused))
  })

  test('a missing reward stays unknown and clearing the bonus removes the reward', async () => {
    const client = await connect(await missingWallet())
    const cardId = 'apple-card'
    const opened = '2026-09-01'
    const added = await client.callTool({
      name: 'add_card',
      arguments: { cardId, bonus: { opened, spend: 500, by: '2027-01-15' } },
    })
    const list = async () =>
      text(await client.callTool({ name: 'list_wallet', arguments: {} }))
    expect(text(added)).toContain('Reward amount not saved.')
    expect(await list()).toContain(
      '$0 of $500 spent, due Jan 15, 2027. Reward amount not saved.',
    )
    await client.callTool({
      name: 'update_card',
      arguments: { cardId, bonus: { opened, dollars: 0.01 } },
    })
    expect(await list()).toContain('Saved reward: $0.01.')
    const cleared = await client.callTool({
      name: 'update_card',
      arguments: { cardId, bonus: null },
    })
    expect(text(cleared)).toContain('welcome bonus no longer tracked')
    expect(await list()).not.toMatch(/Welcome bonus:|Saved reward:/)
  })

  test('a saved reward uses miles and a legacy wallet never claims the current offer as saved', async () => {
    const client = await connect(
      await walletCopy(
        'cards:\n  - id: amex-gold\n    bonus: {opened: 2026-09-01}\n',
      ),
    )
    const added = await client.callTool({
      name: 'add_card',
      arguments: {
        cardId: 'capital-one-venture',
        bonus: { opened: '2026-09-01', points: 12345 },
      },
    })
    expect(text(added)).toContain('Saved reward: 12,345 miles.')
    const listed = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect(text(listed)).toContain('Reward amount not saved.')
    expect(text(listed)).toContain('Saved reward: 12,345 miles.')
  })

  test('a JSON-backed saved wallet works through the same tools', async () => {
    const backend = memoryBackend()
    const client = await connect(
      new JsonWalletStore(catalog, backend, 'your saved wallet'),
    )
    const before = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect(text(before)).toMatch(/no saved wallet yet/)
    await client.callTool({
      name: 'add_card',
      arguments: {
        cardId: 'amex-blue-cash-preferred',
        bonus: { opened: '2026-10-01' },
      },
    })
    const best = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Whole Foods', amount: 100 },
    })
    expect(
      (best.structuredContent as { decision: { cardId: string } }).decision
        .cardId,
    ).toBe('amex-blue-cash-preferred')
    const recorded = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'amex-blue-cash-preferred',
        merchant: 'Whole Foods',
        amount: 100,
      },
    })
    expect(text(recorded)).toMatch(
      /Welcome bonus on Amex Blue Cash Preferred: \$100 of \$3,000/,
    )
    expect(text(recorded)).toMatch(
      /Recorded \$100 on Amex Blue Cash Preferred toward its supermarkets cap:/,
    )
    const saved = JSON.parse((await backend.read()) ?? '{}') as {
      cards: { bonus?: { spent: number } }[]
    }
    expect(saved.cards[0]?.bonus?.spent).toBe(100)
  })

  test('saved point values and memberships apply to every answer, unless asked otherwise', async () => {
    const client = await serve({
      savedWallets: 'account',
      store: new JsonWalletStore(
        catalog,
        memoryBackend(
          JSON.stringify({
            version: 1,
            valuations: { UR: 2 },
            memberships: ['amazon-prime'],
            cards: [{ id: 'amex-gold', cap_usage: {}, activated: [] }],
          }),
        ),
        'your saved wallet',
      ),
    })
    const best = await client.callTool({
      name: 'best_cards_for',
      arguments: { category: 'dining' },
    })
    expect(text(best)).toMatch(/ \d\. Chase Sapphire Preferred Card +6%/)
    const flat = await client.callTool({
      name: 'best_cards_for',
      arguments: { category: 'dining', valuation: 'flat' },
    })
    expect(text(flat)).not.toMatch(/ 1\. Chase Sapphire Preferred Card/)
    const amazon = await client.callTool({
      name: 'best_cards_for',
      arguments: { merchant: 'Amazon' },
    })
    expect(text(amazon)).toMatch(/Prime Visa +5%/)
    const sheet = await client.callTool({
      name: 'cheat_sheet',
      arguments: { everyCard: true },
    })
    expect(text(sheet)).toContain(
      'Picked from every card earnrate knows, not just your saved cards. Your saved memberships and point values still apply.',
    )
    const flatSheet = await client.callTool({
      name: 'cheat_sheet',
      arguments: { everyCard: true, valuation: 'flat' },
    })
    expect(text(flatSheet)).toContain(
      'Picked from every card earnrate knows, not just your saved cards. Your saved memberships still apply.',
    )
    expect(text(flatSheet)).not.toMatch(/point values still apply/)
  })

  test('an account wallet exports, imports and deletes', async () => {
    const backend = memoryBackend()
    const client = await serve({
      savedWallets: 'account',
      store: new JsonWalletStore(catalog, backend, 'your saved wallet'),
    })
    const names = (await client.listTools()).tools.map((t) => t.name)
    for (const name of SAVED_WALLET_TOOLS) expect(names).toContain(name)

    const imported = await client.callTool({
      name: 'import_wallet',
      arguments: {
        yaml: 'memberships: [amazon-prime]\ncards:\n  - id: chase-prime-visa\n  - id: amex-gold\n    checkout_label: Gold\n',
      },
    })
    expect(text(imported)).toMatch(/Imported a wallet with 2 cards/)
    const exported = await client.callTool({
      name: 'export_wallet',
      arguments: {},
    })
    expect(text(exported)).toMatch(/- id: amex-gold\n\s+checkout_label: Gold/)
    expect(text(exported)).toContain('amazon-prime')

    const notWallet = await client.callTool({
      name: 'import_wallet',
      arguments: { yaml: 'cards:\n  - id: not-a-card\n' },
    })
    expect(notWallet.isError).toBe(true)

    const cardNumber = await client.callTool({
      name: 'import_wallet',
      arguments: {
        yaml: 'cards:\n  - id: amex-gold\n    checkout_label: 3782 822463 10006\n',
        replace: true,
      },
    })
    expect(cardNumber.isError).toBe(true)
    expect(text(cardNumber)).toMatch(/looks like it has a card number/)
    expect(await backend.read()).not.toContain('3782')

    const over = { yaml: 'cards:\n  - id: amex-gold\n' }
    const refused = await client.callTool({
      name: 'import_wallet',
      arguments: over,
    })
    expect(refused.isError).toBe(true)
    expect(text(refused)).toMatch(
      /replace what's saved: 2 cards \(Prime Visa, Gold\) and Amazon Prime\./,
    )
    const replaced = await client.callTool({
      name: 'import_wallet',
      arguments: { ...over, replace: true },
    })
    expect(text(replaced)).toMatch(
      /^Replaced what was saved with the imported wallet\.\nBefore: 2 cards \(Prime Visa, Gold\); Amazon Prime\.\nNow: 1 card \(Amex Gold\)\.\n/,
    )
    const again = await client.callTool({
      name: 'import_wallet',
      arguments: { ...over, replace: true },
    })
    expect(text(again)).toMatch(
      /^The imported wallet is the same as what was saved, so nothing changed\./,
    )

    const unconfirmed = await client.callTool({
      name: 'delete_wallet',
      arguments: {},
    })
    expect(unconfirmed.isError).toBe(true)
    expect(await backend.read()).not.toBeNull()
    await client.callTool({
      name: 'delete_wallet',
      arguments: { confirm: true, cards: 1 },
    })
    expect(await backend.read()).toBeNull()
    const after = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect(text(after)).toContain('Your saved wallet has no cards yet.')
    expect(text(after)).not.toMatch(/the user|search_cards|add_card/i)
    const stale = await client.callTool({
      name: 'delete_wallet',
      arguments: { confirm: true, cards: 1 },
    })
    expect(stale.isError).toBe(true)
    expect(text(stale)).toMatch(/holds nothing, not what the user confirmed/)
    const empty = await client.callTool({
      name: 'delete_wallet',
      arguments: { confirm: true, cards: 0 },
    })
    expect(empty.isError).toBeFalsy()
  })

  test('import and delete count memberships and point values, not just cards', async () => {
    const backend = memoryBackend(
      JSON.stringify({
        version: 1,
        memberships: ['amazon-prime'],
        valuations: { UR: 1.5 },
        cards: [],
      }),
    )
    const client = await serve({
      savedWallets: 'account',
      store: new JsonWalletStore(catalog, backend, 'your saved wallet'),
    })
    const imported = await client.callTool({
      name: 'import_wallet',
      arguments: { yaml: 'cards:\n  - id: amex-gold\n' },
    })
    expect(text(imported)).toMatch(
      /replace what's saved: Amazon Prime and Chase Ultimate Rewards \(UR\) at 1\.5¢/,
    )
    const deleted = await client.callTool({
      name: 'delete_wallet',
      arguments: { confirm: true, cards: 0 },
    })
    expect(text(deleted)).toMatch(/pass cards: 0 and saved: 2/)
    expect(await backend.read()).not.toBeNull()
    await client.callTool({
      name: 'delete_wallet',
      arguments: { confirm: true, cards: 0, saved: 2 },
    })
    expect(await backend.read()).toBeNull()
  })

  test('the tool lists cover every tool, and only hosted wallets add account tools', async () => {
    const names = async (saving: WalletSaving) =>
      (await (await serve(saving)).listTools()).tools.map((t) => t.name).sort()
    expect(
      await names({
        savedWallets: 'account',
        store: new JsonWalletStore(catalog, memoryBackend(), 'x'),
      }),
    ).toEqual([...ANSWER_TOOLS, ...SAVED_WALLET_TOOLS].sort())
    expect(
      await names({
        savedWallets: 'file',
        store: new JsonWalletStore(catalog, memoryBackend(), 'x'),
      }),
    ).toEqual(
      [
        ...ANSWER_TOOLS,
        ...SAVED_WALLET_TOOLS.filter(
          (n) => !n.endsWith('_wallet') || n === 'list_wallet',
        ),
      ].sort(),
    )
  })

  test('from no wallet to a recommendation', async () => {
    const file = await missingWallet()
    const client = await connect(file)

    const before = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect(before.isError).toBeFalsy()
    expect(text(before)).toContain(`There's no saved wallet yet (${file}).`)
    expect(text(before)).toContain('every card, or just the cards you name')
    expect(text(before)).toContain('ask to save your cards')
    expect(text(before)).not.toMatch(/the user|search_cards|add_card/i)
    expect(before.structuredContent).toEqual({
      memberships: [],
      membershipNames: [],
      skippedIssuers: [],
      pointValues: [],
      started: null,
      cards: [],
      pastCards: [],
      checklist: [],
    })

    for (const [name, args] of [
      ['best_card_for_purchase', { merchant: 'Whole Foods' }],
      ['cheat_sheet', {}],
      ['compare_welcome_offers', {}],
    ] as const) {
      const empty = await client.callTool({ name, arguments: args })
      expect(empty.isError, name).toBeFalsy()
    }
    const record = await client.callTool({
      name: 'record_purchase',
      arguments: { cardId: 'amex-gold', merchant: 'Whole Foods', amount: 10 },
    })
    expect(record.isError).toBe(true)

    const found = await client.callTool({
      name: 'search_cards',
      arguments: { query: 'amex blue cash preferred' },
    })
    const ids = (found.structuredContent as { cards: { id: string }[] }).cards
    expect(ids.map((c) => c.id)).toEqual(['amex-blue-cash-preferred'])

    const added = await client.callTool({
      name: 'add_card',
      arguments: { cardId: 'amex-blue-cash-preferred', checkoutLabel: 'BCP' },
    })
    expect(added.isError).toBeFalsy()
    expect(added.structuredContent).toMatchObject({
      created: true,
      cardIds: ['amex-blue-cash-preferred'],
    })
    expect(text(added)).not.toMatch(/Still to set/)

    const prime = await client.callTool({
      name: 'add_card',
      arguments: { cardId: 'chase-prime-visa' },
    })
    expect(text(prime)).toMatch(/amazon-prime/)
    await client.callTool({
      name: 'set_memberships',
      arguments: { memberships: ['amazon-prime'] },
    })

    const best = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Amazon', channel: 'online' },
    })
    expect((best.structuredContent as Recommendation).decision?.cardId).toBe(
      'chase-prime-visa',
    )
    expect(await readFile(file, 'utf8')).toContain(
      'memberships: [amazon-prime]\ncards:\n  - id: amex-blue-cash-preferred\n    added: 2026-10-24\n    checkout_label: BCP\n  - id: chase-prime-visa\n    added: 2026-10-24\n',
    )
  })

  test('picks are checked against the card and saved for this period', async () => {
    const file = await walletCopy()
    const client = await connect(file)
    const bad = await client.callTool({
      name: 'update_card',
      arguments: {
        cardId: 'usbank-cash-plus',
        picks: { 'two-percent': ['dining'] },
      },
    })
    expect(bad.isError).toBe(true)
    expect(text(bad)).toMatch(
      /Options: gas-ev-charging, grocery-stores, restaurants/,
    )

    const good = await client.callTool({
      name: 'update_card',
      arguments: {
        cardId: 'usbank-cash-plus',
        picks: { 'two-percent': ['restaurants'] },
      },
    })
    expect(good.isError).toBeFalsy()
    expect(text(good)).toMatch(/: 2% picks: restaurants\./)
    const wallet = await client.callTool({ name: 'list_wallet', arguments: {} })
    const cashPlus = (wallet.structuredContent as WalletSummary).cards.find(
      (c) => c.cardId === 'usbank-cash-plus',
    )
    expect(cashPlus?.chosen).toMatchObject({
      period: '2026-Q4',
      current: true,
      picks: {
        'five-percent': ['tv-internet-streaming', 'movie-theaters'],
        'two-percent': ['restaurants'],
      },
    })
    const gas = await client.callTool({
      name: 'update_card',
      arguments: {
        cardId: 'usbank-cash-plus',
        picks: { 'two-percent': ['gas-ev-charging'] },
      },
    })
    expect(text(gas)).toMatch(/2% picks: gas stations and EV charging\./)
  })

  test('update_card names enrolled when a credit is passed as activated', async () => {
    const client = await connect(
      await walletCopy('cards:\n  - id: chase-sapphire-reserve\n'),
    )
    const result = await client.callTool({
      name: 'update_card',
      arguments: { cardId: 'chase-sapphire-reserve', activated: ['doordash'] },
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain(
      "'doordash' is a credit on chase-sapphire-reserve, not a rule: mark it with enrolled.",
    )
  })

  test("update_card's picks say a saved BofA tier's rate, and the card's own without one", async () => {
    const picked = async (memberships: string) => {
      const client = await connect(
        await walletCopy(
          `memberships: [${memberships}]\ncards:\n  - id: bank-of-america-customized-cash-rewards\n`,
        ),
      )
      return text(
        await client.callTool({
          name: 'update_card',
          arguments: {
            cardId: 'bank-of-america-customized-cash-rewards',
            picks: { 'three-percent': ['dining'] },
          },
        }),
      )
    }
    expect(await picked('bofa-rewards-preferred-plus')).toMatch(
      /: 3\.75% picks with your BofA Rewards Preferred Plus tier: restaurants\./,
    )
    expect(await picked('')).toMatch(/: 3% picks: restaurants\./)
  })

  test('add_card and update_card set an optional opening date', async () => {
    const file = await walletCopy('cards:\n  - id: amex-gold # mine\n')
    const client = await connect(file)
    const added = await client.callTool({
      name: 'add_card',
      arguments: { cardId: 'bank-of-america-customized-cash-rewards' },
    })
    expect(added.isError).toBeFalsy()
    const bad = await client.callTool({
      name: 'update_card',
      arguments: {
        cardId: 'bank-of-america-customized-cash-rewards',
        opened: '2027-01-01',
      },
    })
    expect(bad.isError).toBe(true)
    const set = await client.callTool({
      name: 'update_card',
      arguments: {
        cardId: 'bank-of-america-customized-cash-rewards',
        opened: '2026-03-04',
        picks: { 'three-percent': ['dining'] },
      },
    })
    expect(text(set)).toMatch(/opened Mar 4, 2026/)
    expect(await readFile(file, 'utf8')).toContain(
      '  - id: amex-gold # mine\n  - id: bank-of-america-customized-cash-rewards\n    added: 2026-10-24\n    opened: 2026-03-04\n',
    )
    const wallet = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect(
      (wallet.structuredContent as WalletSummary).cards.find(
        (c) => c.cardId === 'bank-of-america-customized-cash-rewards',
      ),
    ).toMatchObject({
      opened: '2026-03-04',
      intro: { state: 'active', until: '2027-03-03', days: 365 },
    })
    expect(text(wallet)).toMatch(
      /Opened Mar 4, 2026: first-year rates through Mar 3, 2027\./,
    )
    const best = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Chipotle', channel: 'in_store' },
    })
    expect(
      (best.structuredContent as Recommendation).decision?.effectiveReturnPct,
    ).toBeCloseTo(6)
  })

  test('merchant credits: enrolled and used through update_card, listed with what is left, used up by record_purchase', async () => {
    const file = await walletCopy('cards:\n  - id: citi-double-cash # mine\n')
    const client = await connect(file)
    const added = await client.callTool({
      name: 'add_card',
      arguments: { cardId: 'amex-platinum', enrolled: ['lululemon'] },
    })
    expect(added.isError).toBeFalsy()
    const set = await client.callTool({
      name: 'update_card',
      arguments: { cardId: 'amex-platinum', creditUsed: { lululemon: 40 } },
    })
    expect(text(set)).toMatch(/\$40 of the Lululemon credit used this period/)
    expect(text(set)).toMatch(
      /Still on its to-do list:\n- Use your \$75 Lululemon credit on Amex Platinum by Dec 31, 2026: \$35 left\./,
    )
    const wallet = await client.callTool({ name: 'list_wallet', arguments: {} })
    const platinum = (wallet.structuredContent as WalletSummary).cards.find(
      (c) => c.cardId === 'amex-platinum',
    )
    expect(platinum?.credits).toContainEqual(
      expect.objectContaining({ id: 'lululemon', enrolled: true, left: 35 }),
    )
    expect(text(wallet)).toMatch(
      /Credit: \$75 back each quarter at Lululemon: \$35 left this quarter/,
    )
    expect(text(wallet)).toMatch(/Use your \$75 Lululemon credit on/)
    const best = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Lululemon', amount: 100, channel: 'in_store' },
    })
    const rec = best.structuredContent as Recommendation
    expect(rec.decision?.cardId).toBe('amex-platinum')
    expect(rec.ranked[0]?.credit).toMatchObject({ dollars: 35 })
    expect(text(best)).toMatch(/plus \$35 back from its Lululemon credit/)
    const recorded = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'amex-platinum',
        merchant: 'Lululemon',
        amount: 100,
        channel: 'in_store',
      },
    })
    expect(text(recorded)).toMatch(
      /Used \$35 of Amex Platinum's Lululemon credit/,
    )
    expect(text(recorded)).toMatch(
      /Started tracking spend on Amex Platinum this year with this purchase: \$100\. Spending on it earlier this year isn't counted/,
    )
    expect(text(recorded)).not.toMatch(/to go for the/)
    expect(await readFile(file, 'utf8')).toContain(
      '    credit_usage:\n      lululemon: { period: 2026-Q4, used: 75 }\n',
    )
    expect(await readFile(file, 'utf8')).toContain('# mine')
  })

  test('a subscription credit: counted in full once enrolled, with nothing for record_purchase to use up', async () => {
    const before =
      'cards:\n  - id: amex-blue-cash-preferred # mine\n    enrolled: [disney-streaming]\n    credit_usage:\n      disney-streaming: { period: 2026-10, used: 4 }\n'
    const file = await walletCopy(before)
    const client = await connect(file)
    const wallet = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect(text(wallet)).toMatch(
      /Credit: \$10 back each month at Disney\+, Hulu and ESPN: counted in full each month while the subscription is billed to the card\./,
    )
    expect(text(wallet)).not.toMatch(/Use your \$10/)
    const [bcp] = (wallet.structuredContent as WalletSummary).cards
    expect(bcp?.credits).toContainEqual(
      expect.objectContaining({
        id: 'disney-streaming',
        subscription: true,
        used: 0,
        left: 10,
      }),
    )
    const recorded = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'amex-blue-cash-preferred',
        merchant: 'Disney+',
        amount: 10.99,
        date: '2026-10-20',
      },
    })
    expect(recorded.isError).toBeFalsy()
    expect(text(recorded)).toMatch(
      /Disney\+, Hulu and ESPN credit pays this subscription each month, so there's nothing to track for it\./,
    )
    expect(text(recorded)).not.toMatch(/Used \$/)
    expect(await readFile(file, 'utf8')).toBe(before)
    const set = await client.callTool({
      name: 'update_card',
      arguments: {
        cardId: 'amex-blue-cash-preferred',
        creditUsed: { 'disney-streaming': 6 },
      },
    })
    expect(set.isError).toBeFalsy()
    expect(text(set)).toMatch(
      /nothing kept for the Disney\+, Hulu and ESPN credit/,
    )
    expect(await readFile(file, 'utf8')).toContain(
      'disney-streaming: { period: 2026-10, used: 4 }',
    )
  })

  test('record_purchase counts Whole Foods toward the Blue Cash Preferred cap only in the U.S.', async () => {
    const cardId = 'amex-blue-cash-preferred'
    const file = await walletCopy(`cards:\n  - id: ${cardId}\n`)
    const client = await connect(file)
    const record = (country: string) =>
      client.callTool({
        name: 'record_purchase',
        arguments: { cardId, merchant: 'Whole Foods', amount: 80, country },
      })
    expect((await record('GB')).structuredContent).toMatchObject({
      recorded: false,
    })
    expect((await record('US')).structuredContent).toMatchObject({
      booking: { before: 0, after: 80 },
    })
  })

  test('record_purchase accepts country and defaults to U.S. credit eligibility', async () => {
    const file = await walletCopy('cards:\n  - id: amex-gold\n')
    const client = await connect(file)
    const ride = { cardId: 'amex-gold', merchant: 'Uber', amount: 10 }
    const abroad = await client.callTool({
      name: 'record_purchase',
      arguments: { ...ride, country: 'fr' },
    })
    expect(abroad.structuredContent).toMatchObject({ credits: [] })
    const inferred = await client.callTool({
      name: 'record_purchase',
      arguments: { ...ride, merchant: 'Uber abroad' },
    })
    expect(inferred.structuredContent).toMatchObject({ credits: [] })
    const home = await client.callTool({
      name: 'record_purchase',
      arguments: ride,
    })
    expect(home.structuredContent).toMatchObject({
      credits: [{ creditId: 'uber-cash', before: 0, after: 10 }],
    })
  })

  test('recording a purchase at a subscription that needs no enrolling marks its credit used', async () => {
    const file = await walletCopy('cards:\n  - id: amex-platinum # mine\n')
    const client = await connect(file)
    const recorded = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'amex-platinum',
        merchant: 'Walmart+',
        amount: 12.95,
        date: '2026-10-20',
      },
    })
    expect(recorded.isError).toBeFalsy()
    expect(text(recorded)).toMatch(
      /Marked Amex Platinum's Walmart\+ membership credit as one you use\./,
    )
    expect(await readFile(file, 'utf8')).toContain('walmart-plus')
    const skipped = await walletCopy(
      'cards:\n  - id: amex-platinum # mine\n    skipped_credits: [walmart-plus]\n',
    )
    const again = await connect(skipped)
    const declined = await again.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'amex-platinum',
        merchant: 'Walmart+',
        amount: 12.95,
        date: '2026-10-20',
      },
    })
    expect(text(declined)).not.toMatch(/Marked/)
  })

  test("a credit earnrate can't match to a purchase: marked used through update_card, never used by record_purchase", async () => {
    const file = await walletCopy('cards:\n  - id: citi-double-cash # mine\n')
    const client = await connect(file)
    const added = await client.callTool({
      name: 'add_card',
      arguments: { cardId: 'amex-platinum', enrolled: ['airline-fee'] },
    })
    expect(added.isError).toBeFalsy()
    const best = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'Delta', amount: 60, channel: 'online' },
    })
    const rec = best.structuredContent as Recommendation
    expect(
      rec.ranked.find((r) => r.cardId === 'amex-platinum')?.credit ?? null,
    ).toBeNull()
    expect(text(best)).not.toMatch(/airline fee credit/)
    const recorded = await client.callTool({
      name: 'record_purchase',
      arguments: {
        cardId: 'amex-platinum',
        merchant: 'Delta',
        amount: 60,
        channel: 'online',
      },
    })
    expect(text(recorded)).not.toMatch(/airline fee credit/)
    expect(await readFile(file, 'utf8')).not.toContain('credit_usage')
    const set = await client.callTool({
      name: 'update_card',
      arguments: { cardId: 'amex-platinum', creditUsed: { 'airline-fee': 60 } },
    })
    expect(set.isError).toBeFalsy()
    const wallet = await client.callTool({ name: 'list_wallet', arguments: {} })
    const platinum = (wallet.structuredContent as WalletSummary).cards.find(
      (c) => c.cardId === 'amex-platinum',
    )
    expect(platinum?.credits).toContainEqual(
      expect.objectContaining({ id: 'airline-fee', listed: true, left: 140 }),
    )
    expect(text(wallet)).toMatch(
      /Credit: \$200 back each calendar year on incidental fees charged by the one airline you select: \$140 left this year, through Dec 31, \d{4}; earnrate can't tell which purchases it covers, so mark what you've used\./,
    )
    expect(text(wallet)).toMatch(/Use your \$200 airline fee credit on/)
  })

  test("credits the user doesn't use: set through update_card, listed, and out of the fee math", async () => {
    const file = await walletCopy('cards:\n  - id: amex-gold # mine\n')
    const client = await connect(file)
    const set = await client.callTool({
      name: 'update_card',
      arguments: {
        cardId: 'amex-gold',
        enrolled: ['dunkin'],
        skippedCredits: ['uber-cash'],
      },
    })
    expect(text(set)).toMatch(/not using the Uber Cash/)
    const wallet = await client.callTool({ name: 'list_wallet', arguments: {} })
    const gold = (wallet.structuredContent as WalletSummary).cards[0]
    expect(gold?.credits).toContainEqual(
      expect.objectContaining({ id: 'uber-cash', skipped: true }),
    )
    expect(gold?.usedCredits).toBe(84)
    expect(text(wallet)).toMatch(
      /Amex Gold's credit you use \(Dunkin'\) counts against its fee: \$84 a year\./,
    )
    const sim = await client.callTool({
      name: 'simulate_spending',
      arguments: { compareToWallet: true },
    })
    expect(sim.isError).toBeFalsy()
    expect(
      (sim.structuredContent as { current: { heldCredits: number } }).current
        .heldCredits,
    ).toBe(84)
    expect(await readFile(file, 'utf8')).toContain(
      '    skipped_credits: [uber-cash]\n',
    )
  })

  test('a free night: listed, asked about, marked used through update_card, and counted in the renewal check', async () => {
    const file = await walletCopy(
      "cards:\n  - id: chase-ihg-one-rewards-premier # mine\n    anniversary: '11-15'\n",
    )
    const client = await connect(file)
    const search = await client.callTool({
      name: 'search_cards',
      arguments: { query: 'ihg premier' },
    })
    expect(
      (
        search.structuredContent as {
          cards: { id: string; freeNights: { id: string; value: number }[] }[]
        }
      ).cards.find((c) => c.id === 'chase-ihg-one-rewards-premier')?.freeNights,
    ).toEqual([
      expect.objectContaining({ id: 'anniversary-night', value: 250 }),
    ])
    const before = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect(text(before)).toMatch(
      /Do you use IHG One Rewards Premier's IHG Food & Beverage credit and anniversary free night\?/,
    )
    expect(text(before)).toMatch(
      /Set up IHG One Rewards Premier's United TravelBank credit/,
    )
    expect(text(before)).toMatch(
      /Its anniversary free night \(up to \$250\) isn't counted until you say you use it/,
    )
    const set = await client.callTool({
      name: 'update_card',
      arguments: {
        cardId: 'chase-ihg-one-rewards-premier',
        enrolled: ['anniversary-night'],
      },
    })
    expect(set.isError).toBeFalsy()
    const after = await client.callTool({ name: 'list_wallet', arguments: {} })
    const ihg = (after.structuredContent as WalletSummary).cards[0]
    expect(ihg?.freeNights).toEqual([
      expect.objectContaining({ id: 'anniversary-night', confirmed: true }),
    ])
    expect(ihg?.usedCredits).toBe(250)
    expect(text(after)).not.toMatch(/Do you use[^?\n]*free night/)
    expect(text(after)).toMatch(
      /plus up to \$250 for its anniversary free night: about \$\d+ a year ahead after the fee, but only with the free night at its full value\./,
    )
    expect(await readFile(file, 'utf8')).toContain(
      '    enrolled: [anniversary-night]\n',
    )
  })

  test("what a free night is worth: update_card saves it, and Aspire's uncapped night counts only with it", async () => {
    const file = await walletCopy(
      "cards:\n  - id: amex-hilton-honors-aspire # mine\n    anniversary: '11-15'\n",
    )
    const client = await connect(file)
    const before = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect(text(before)).toContain(
      "Free night: An anniversary free night each year, with no point cap: not counted against the annual fee until you say what it's worth to you.",
    )
    expect(text(before)).not.toMatch(/Do you use [^?]*free night/)
    const set = await client.callTool({
      name: 'update_card',
      arguments: {
        cardId: 'amex-hilton-honors-aspire',
        nightValues: { 'anniversary-night': 500 },
      },
    })
    expect(set.isError).toBeFalsy()
    expect(text(set)).toContain('its anniversary free night worth $500 to you')
    const after = await client.callTool({ name: 'list_wallet', arguments: {} })
    const aspire = (after.structuredContent as WalletSummary).cards[0]
    expect(aspire?.freeNights).toEqual([
      expect.objectContaining({
        id: 'anniversary-night',
        points: null,
        value: null,
        ownValue: 500,
        confirmed: true,
      }),
    ])
    expect(aspire?.usedCredits).toBe(500)
    expect(text(after)).toContain(
      'An anniversary free night each year, with no point cap (worth $500 to you): you use it, so it counts against the annual fee.',
    )
    const search = await client.callTool({
      name: 'search_cards',
      arguments: { query: 'hilton aspire' },
    })
    expect(text(search)).toMatch(
      /is the fee worth it\? With \$1,000 a year at Hilton, the .*Aspire covers .*, with the credits you've marked used \(\$500 a year\)\./,
    )
    expect(await readFile(file, 'utf8')).toBe(
      "cards:\n  - id: amex-hilton-honors-aspire # mine\n    anniversary: '11-15'\n    enrolled: [anniversary-night]\n    night_values:\n      anniversary-night: 500\n",
    )
    const refused = await client.callTool({
      name: 'update_card',
      arguments: {
        cardId: 'amex-hilton-honors-aspire',
        nightValues: { 'anniversary-night': 9000 },
      },
    })
    expect(refused.isError).toBe(true)
    expect(text(refused)).toMatch(/at most \$5,000/)
  })

  test('best_cards_for puts cards with a store credit first', async () => {
    const client = await connect(await walletCopy())
    const result = await client.callTool({
      name: 'best_cards_for',
      arguments: { merchant: 'Lululemon' },
    })
    expect(
      (result.structuredContent as { credits: { cardId: string }[] }).credits,
    ).toEqual([expect.objectContaining({ cardId: 'amex-platinum' })])
    expect(text(result)).toMatch(
      /^Best cards for Lululemon\n\nWith a statement credit at Lululemon:\n\n- The Platinum Card from American Express: \$75 back each quarter, then 1x Amex Membership Rewards \(enroll first\)[^]*\nBy rate:\n\n 1\. /,
    )
  })

  test('a wallet can hold memberships with no cards', async () => {
    const client = await connect(
      await walletCopy(
        'memberships: [amazon-prime]\ncards:\n  - id: amex-gold\n',
      ),
    )
    const removed = await client.callTool({
      name: 'remove_card',
      arguments: { cardId: 'amex-gold' },
    })
    expect(text(removed)).toMatch(/no cards now; answers cover every card/)
    const best = await client.callTool({
      name: 'best_cards_for',
      arguments: { merchant: 'Amazon' },
    })
    expect(text(best)).toMatch(/With your Amazon Prime/)
    const listed = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect(text(listed)).toMatch(/has no cards yet/)
    expect(text(listed)).not.toMatch(
      /no saved wallet yet|the user|search_cards|add_card/i,
    )
    expect(text(listed)).toMatch(
      /Memberships: Amazon Prime\.\n[^]*\nids: memberships amazon-prime$/,
    )
  })
})
