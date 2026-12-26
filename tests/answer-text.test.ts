import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { copyFile, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { run } from '../src/cli/run.ts'
import { FileWalletStore } from '../src/data/file-store.ts'
import { loadCatalog } from '../src/data/load.ts'
import { JsonWalletStore } from '../src/data/store.ts'
import { cardDetails } from '../src/engine/card-details.ts'
import { changeHeadline, datedChanges } from '../src/engine/changes.ts'
import { cheatSheet } from '../src/engine/cheat-sheet.ts'
import { repeatRuleSentence } from '../src/engine/repeat-bonus.ts'
import { searchCards } from '../src/engine/setup.ts'
import { periodKeysText } from '../src/engine/text.ts'
import { walletFromCards } from '../src/engine/transient.ts'
import { formatCardInfo } from '../src/format/cards.ts'
import { stalePicksText } from '../src/format/wallet.ts'
import { createEarnrateServer, type WalletSaving } from '../src/mcp/server.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { TODAY } from './golden/fixtures.ts'
import { EXAMPLE_WALLET, memoryBackend, text } from './helpers.ts'

const catalog = await loadCatalog()
// After the Atmos Business changes of 2026-11-22.
const LATER = '2026-11-29'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c()
})

async function walletCopy(contents?: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-text-'))
  const file = path.join(dir, 'wallet.yaml')
  if (contents === undefined) await copyFile(EXAMPLE_WALLET, file)
  else await writeFile(file, contents)
  return file
}

async function serve(saving: WalletSaving, today = TODAY) {
  const handler = createMcpHandler(() =>
    createEarnrateServer({
      catalog,
      ...saving,
      today: () => today,
      llm: null,
      missed: null,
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

const local = async (contents?: string, today = TODAY) =>
  serve(
    {
      savedWallets: 'file',
      store: new FileWalletStore(catalog, await walletCopy(contents)),
    },
    today,
  )

const hosted = (initial: string | null = null) =>
  serve({
    savedWallets: 'account',
    store: new JsonWalletStore(
      catalog,
      memoryBackend(initial),
      'your saved wallet',
    ),
  })

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<string> {
  const result = await client.callTool({ name, arguments: args })
  expect(result.isError, `${name}: ${text(result)}`).toBeFalsy()
  return text(result)
}

async function cli(argv: string[], wallet = EXAMPLE_WALLET) {
  let stdout = ''
  const code = await run(argv, {
    env: { EARNRATE_MISSED_MERCHANTS: 'off', [WALLET_ENV_VAR]: wallet },
    today: TODAY,
    stdout: (t) => (stdout += t),
    stderr: () => undefined,
  })
  expect(code).toBe(0)
  return stdout
}

describe('search_cards', () => {
  test("a one-rate card's rate is valued, and missing offers and changes are said", async () => {
    const out = await call(await local(), 'search_cards', {
      query: 'robinhood gold',
    })
    expect(out).toContain(
      'earns: 3x Robinhood Gold Card points on everything (3% back)',
    )
    expect(out).not.toContain('everything else')
    expect(out).toContain(
      "point value: Robinhood Gold Card points at 1¢ (earnrate's default)",
    )
    expect(out).toContain(
      "welcome offer: there's no published welcome offer on Robinhood's pages right now",
    )
    expect(out).toContain(
      "welcome offer history: earnrate hasn't recorded a public offer for it",
    )
    expect(out).toContain('recent changes: none in the last 60 days')
  })

  test('a saved point value values every rate', async () => {
    const client = await local()
    await call(client, 'set_point_values', { values: { MR: 1.7 } })
    const out = await call(client, 'search_cards', { query: 'amex gold' })
    expect(out).toContain(
      '4x Amex Membership Rewards at restaurants (6.8% back, first $50,000 a calendar year)',
    )
    expect(out).toContain(
      'point value: Amex Membership Rewards (MR) at 1.7¢ (your saved value)',
    )
  })

  test('the repeat-bonus rule reads as sentences', async () => {
    const out = await call(await local(), 'search_cards', {
      query: 'sapphire preferred',
    })
    expect(out).not.toMatch(/Again\?|Getting it again/)
    expect(out).toContain(
      'The new cardmember bonus may not be available to you if you previously held this card',
    )
    const card = catalog.cards.find(
      (c) => c.id === 'bank-of-america-customized-cash-rewards',
    )
    if (!card) throw new Error('no card')
    expect(repeatRuleSentence(catalog, card)).toBe(
      'Bank of America may not pay it again within 24 months of when you last had this card.',
    )
  })

  test("an offer whose note states its wait doesn't say it again", async () => {
    const out = await call(await local(), 'search_cards', {
      query: 'discover it cash back',
    })
    expect(out.match(/48 months/g)).toHaveLength(1)
    expect(out).not.toContain('Getting it again')
    expect(out).toContain(
      'Existing or previous cardmembers may not be eligible if they received a new cardmember bonus for this product in the past 48 months.',
    )
    const card = catalog.cards.find((c) => c.id === 'discover-it-cash-back')
    if (!card) throw new Error('no card')
    expect(repeatRuleSentence(catalog, card)).toBe(
      'Discover may not pay it again within 48 months of your last bonus on this card.',
    )
  })

  test("a card's anniversary line names what it resets", () => {
    const line = (id: string) => {
      const found = searchCards(catalog, id, null, TODAY).cards.find(
        (c) => c.id === id,
      )
      if (!found) throw new Error(`no ${id}`)
      return formatCardInfo(catalog, found)
    }
    const atmos = line('bank-of-america-atmos-rewards-business')
    expect(atmos).toContain("its spend bonuses reset on the card's anniversary")
    expect(atmos).not.toMatch(/\bcap\b/)
    expect(line('pnc-cash-rewards-visa')).toContain(
      "its cap resets on the card's anniversary",
    )
  })

  test("a membership tier's rate change shares its base rate's line", () => {
    const [details] =
      cardDetails(
        catalog,
        ['bank-of-america-atmos-rewards-business'],
        null,
        LATER,
        { feeWorth: false },
      ) ?? []
    const changes = details?.changes ?? []
    expect(changes).toContainEqual(
      expect.stringContaining(
        'rate at gas stations, EV charging, transit, shipping and couriers: 2x Atmos Rewards points (2.2x with Bank of America small business checking or savings) → none',
      ),
    )
    expect(changes).toContainEqual(
      expect.stringContaining(
        'rate at restaurants and caterers: none → 2x Atmos Rewards points (2.2x with Bank of America small business checking or savings)',
      ),
    )
    expect(changes.filter((c) => c.includes('2.2x Atmos'))).toEqual([])
    const headlines = datedChanges(catalog.changes ?? [])
      .filter(
        (d) =>
          d.change.cause === 'issuer' &&
          d.change.cards?.[0] === 'bank-of-america-atmos-rewards-business' &&
          d.change.field?.startsWith('rules.') === true,
      )
      .map((d) => changeHeadline(catalog, d.change))
    expect(headlines).toHaveLength(2)
  })
})

describe('answers', () => {
  test('the cheat sheet says the point values and memberships it used', async () => {
    const client = await local()
    await call(client, 'set_point_values', { values: { MR: 1.7 } })
    const out = await call(client, 'cheat_sheet')
    expect(out).toContain('\nAssumes these memberships: Amazon Prime.\n')
    expect(out).toMatch(
      /\nPoints count at 1\.7¢ for Amex Membership Rewards[^\n]*\.\n/,
    )
    const bofa = walletFromCards(
      catalog,
      {
        cards: [{ id: 'bank-of-america-customized-cash-rewards' }],
        memberships: ['bofa-rewards-preferred-plus'],
      },
      TODAY,
    )
    if (typeof bofa === 'string') throw new Error(bofa)
    expect(cheatSheet(catalog, bofa, TODAY).assumptions).toContain(
      'Assumes these memberships: BofA Rewards Preferred Plus.',
    )
    const printed = await cli(['cheatsheet'])
    expect(printed).toContain('Assumes these memberships: Amazon Prime.')
    expect(printed).toMatch(/Points count [^\n]*Amex Membership Rewards/)
  })

  test("a store's network limit says which way of buying it applies to", async () => {
    const client = await local()
    const lookup = (args: Record<string, string>) =>
      call(client, 'resolve_merchant', args)
    expect(await lookup({ merchant: 'Costco' })).toContain(
      'Takes only Visa in-store.',
    )
    expect(await lookup({ merchant: 'Costco', channel: 'online' })).toContain(
      'Takes only Visa and Mastercard online.',
    )
    expect(await lookup({ merchant: 'Lululemon' })).toContain(
      'Takes Visa, Mastercard, American Express and Discover.',
    )
  })

  test('a store whose category names what it sells reads as its seller', async () => {
    const client = await local()
    const answer = (merchant: string) =>
      call(client, 'best_card_for_purchase', { merchant })
    expect(await answer('Delta Air Lines')).toContain(
      'Assumes Delta Air Lines counts as airfare.',
    )
    expect(await answer('Carnival Cruise Line')).toContain(
      'Assumes Carnival Cruise Line counts as a cruise line.',
    )
    expect(await answer('Uber')).toContain(
      'Assumes Uber counts as a rideshare or taxi.',
    )
  })

  test('"pay my taxes" is as sure as the category read', async () => {
    const client = await local()
    expect(
      await call(client, 'resolve_merchant', { merchant: 'pay my taxes' }),
    ).toMatch(/high confidence/)
    const out = await call(client, 'best_card_for_purchase', {
      merchant: 'pay my taxes',
    })
    expect(out).toMatch(/This is a sure answer\./)
    expect(out).not.toMatch(/This is a guess/)
  })

  test('a card at its base rate says when its bonus leaves this purchase out', async () => {
    const client = await local()
    const caterer = await call(client, 'best_card_for_purchase', {
      merchant: 'caterer',
      cards: [
        { cardId: 'chase-sapphire-preferred' },
        { cardId: 'citi-double-cash' },
      ],
    })
    expect(caterer).toContain(
      "1x Chase Ultimate Rewards, its everyday rate, 1% back at 1¢ a point. Chase's 3x at restaurants doesn't count caterers.",
    )
    expect(caterer).toContain(
      '2% cash back, its everyday rate (no bonus here).',
    )
    const walmart = await call(client, 'best_card_for_purchase', {
      merchant: 'walmart',
      cards: [{ cardId: 'verizon-visa-card' }],
      memberships: ['verizon-account'],
    })
    expect(walmart).toMatch(
      /its everyday rate\. Synchrony's \d+% [^.]* doesn't count Walmart\./,
    )
  })

  test("a rule the purchase couldn't have earned isn't named", async () => {
    const costco = await call(await local(), 'best_card_for_purchase', {
      merchant: 'costco',
      channel: 'in_store',
    })
    expect(costco).not.toContain("doesn't count Costco")
    expect(costco).toContain(
      '1x Chase Ultimate Rewards, its everyday rate (no bonus here), 1% back at 1¢ a point.',
    )
    const online = await call(await local(), 'best_card_for_purchase', {
      merchant: 'costco',
      channel: 'online',
    })
    expect(online).toContain(
      "Chase's 3x on meal kits, online grocery and delivery doesn't count Costco.",
    )
    const picked = await call(
      await local(
        'cards:\n  - id: usbank-cash-plus\n    chosen:\n      period: 2026-Q4\n      picks:\n        five-percent: [department-stores, movie-theaters]\n        two-percent: [gas-ev-charging]\n',
      ),
      'best_card_for_purchase',
      { merchant: 'costco' },
    )
    expect(picked).toContain(
      "1% cash back, its everyday rate. U.S. Bank's 5% on department stores doesn't count Costco.",
    )
    const everyCard = await call(await local('cards: []\n'), 'best_cards_for', {
      merchant: 'costco',
    })
    expect(everyCard).not.toContain("U.S. Bank's 5% on department stores")
  })

  test("a rule paid only at another store isn't named", async () => {
    const out = await call(await local(), 'best_card_for_purchase', {
      merchant: 'lululemon',
      cards: [{ cardId: 'chase-sapphire-preferred' }],
    })
    expect(out).not.toContain('Peloton')
    expect(out).toContain(
      '1x Chase Ultimate Rewards, its everyday rate (no bonus here), 1% back at 1¢ a point.',
    )
  })

  test('an offer ruled out by a held card says so in its heading', async () => {
    const out = await call(await local(), 'compare_welcome_offers', {
      compare: ['chase-sapphire-preferred', 'capital-one-venture-x'],
    })
    expect(out).toMatch(
      / 2\. Chase Sapphire Preferred Card +likely not eligible\n/,
    )
    expect(out).not.toContain('would be about')
    expect(out).toMatch(
      /\n {4}Public offer as of [^\n]*\. The bonus alone is worth about \$\d+ after the first year's fee\.\n[^]*Chase Sapphire Preferred/,
    )
    const one = await call(await local(), 'compare_welcome_offers', {
      compare: ['chase-sapphire-preferred'],
    })
    expect(one).toMatch(
      / 1\. Chase Sapphire Preferred Card +likely not eligible[;\n]/,
    )
    expect(one).not.toContain('listed last')
    const everyday = await call(await local(), 'compare_welcome_offers', {
      compare: ['amex-blue-cash-everyday'],
    })
    expect(everyday).toContain(
      "Likely not eligible: you hold Blue Cash Preferred, and American Express' terms rule out its cardholders.",
    )
    const none = await call(await local(), 'compare_welcome_offers', {})
    expect(none).toContain(
      "\nEach offer is the public one on the bank's page on the date shown; earnrate checks them twice a week. Its history line is the highest public offer earnrate has recorded for the card. That misses offers that came and went between checks, and offers sent to people directly. ",
    )
    expect(none).toMatch(
      /\n\d+ matching cards have no published offer on file\.\n/,
    )
    const printed = await cli([
      'offers',
      '--compare',
      'chase-sapphire-preferred,capital-one-venture-x',
    ])
    expect(printed).toMatch(
      /Chase Sapphire Preferred Card +likely not eligible/,
    )
  })

  test('reasons sit under the card names, with ten or more cards', async () => {
    const ten = [
      'amex-gold',
      'amex-blue-cash-preferred',
      'chase-sapphire-preferred',
      'chase-freedom-flex',
      'chase-prime-visa',
      'citi-double-cash',
      'capital-one-savor',
      'sofi-unlimited-2',
      'wells-fargo-active-cash',
      'chase-freedom-unlimited',
    ].map((cardId) => ({ cardId }))
    const out = await call(await local(), 'best_card_for_purchase', {
      merchant: 'hardware store',
      cards: ten,
    })
    const lines = out.split('\n')
    const ranked = lines.filter((l) => /^ +\d+\. /.test(l))
    expect(ranked.length).toBeGreaterThanOrEqual(10)
    for (const [i, line] of lines.entries()) {
      const at = /^( +\d+\. )/.exec(line)?.[1]?.length
      const next = lines[i + 1] ?? ''
      if (at === undefined || next.trim() === '' || /^ +\d+\. /.test(next))
        continue
      expect(next.length - next.trimStart().length, next).toBe(at)
    }
  })

  test('every best_cards_for answer leads with its title and what it ranks', async () => {
    const client = await local()
    const groceries = await call(client, 'best_cards_for', {
      merchant: 'groceries',
    })
    expect(groceries).toMatch(
      /^Best cards for groceries\nRanks purchases at supermarkets; superstores and warehouse clubs don't count\.\n\n 1\. /,
    )
    const taxes = await call(client, 'best_cards_for', {
      merchant: 'pay my taxes',
    })
    expect(taxes).toMatch(
      /^Best cards for taxes\nRanks purchases on taxes\.\n\nAfter the lowest IRS card fee, 1\.75%, [^\n]+ comes out about 0\.25% ahead\.\n\n 1\. /,
    )
    expect(taxes.match(/Ranks purchases on taxes/g)).toHaveLength(1)
  })

  test("the Best Buy card's restaurant reason names bars, and only at restaurants", async () => {
    const client = await local()
    for (const merchant of ['restaurant', 'safeway']) {
      const out = await call(client, 'best_card_for_purchase', {
        merchant,
        cards: [{ cardId: 'citi-my-best-buy-visa' }],
      })
      expect(out, merchant).toContain(
        '1x My Best Buy rewards on restaurants, including bars, and grocery stores, 2% back at 2¢ a point.\n',
      )
      expect(out, merchant).not.toContain('Bars count')
    }
  })

  test("a saved point value a card can't use here says why", async () => {
    const client = await local('cards:\n  - id: citi-double-cash\n')
    await call(client, 'set_point_values', { values: { UR: 1.5 } })
    const said =
      'Chase Freedom Unlimited counts as cash back at 1¢: your saved 1.5¢ for Chase Ultimate Rewards (UR) needs a Chase Sapphire Preferred, Chase Sapphire Reserve or Ink Business Preferred to combine its rewards with.'
    expect(
      await call(client, 'best_cards_for', { merchant: 'costco' }),
    ).toContain(said)
    expect(
      await call(client, 'best_card_for_purchase', {
        merchant: 'costco',
        cards: [{ cardId: 'chase-freedom-unlimited' }],
      }),
    ).toContain(said)
    const pooled = await call(client, 'best_card_for_purchase', {
      merchant: 'costco',
      cards: [
        { cardId: 'chase-freedom-unlimited' },
        { cardId: 'chase-sapphire-preferred' },
      ],
    })
    expect(pooled).not.toContain('to combine')
    expect(pooled).toContain('at 1.5¢ for Chase Ultimate Rewards')
  })

  test('every card ranks a card that combines through a held one as it would in the wallet', async () => {
    const client = await local(
      'valuations:\n  UR: 1.5\ncards:\n  - id: chase-sapphire-preferred\n  - id: chase-freedom-unlimited\n',
    )
    const every = await call(client, 'best_cards_for', { merchant: 'costco' })
    expect(every).not.toContain('to combine')
    expect(every).toMatch(/Chase Freedom Unlimited +2\.25%/)
    expect(every).toContain(
      'Chase Freedom Unlimited counts as Chase Ultimate Rewards (UR) at 1.5¢, combined with your Chase Sapphire Preferred.',
    )
    const own = await call(client, 'best_card_for_purchase', {
      merchant: 'costco',
    })
    expect(own).toMatch(/Freedom Unlimited +2\.25%/)
  })

  test("a credit's line says its period once and closes its aside before the date", async () => {
    const out = await call(
      await local('cards:\n  - id: chase-freedom-flex\n'),
      'list_wallet',
    )
    expect(out.match(/then tell earnrate you use the credit\./g)).toHaveLength(
      2,
    )
    expect(out).toContain(
      'Credit: $10 back each quarter on one non-restaurant DoorDash order, such as groceries or retail, through Dec 31, 2029: activate DashPass with the card, then tell earnrate you use the credit.',
    )
  })

  test("a credit the issuer activates says so in the issuer's word", async () => {
    const client = await local(
      'cards:\n  - id: chase-sapphire-reserve\n  - id: amex-gold\n  - id: amex-platinum\n',
    )
    const dash = await call(client, 'best_card_for_purchase', {
      merchant: 'doordash',
    })
    expect(dash).toContain(
      "Or Chase Sapphire Reserve, if you've activated DashPass with it: its DoorDash credit has $15 left this month.",
    )
    expect(dash).toContain(
      'Has a DoorDash credit ($15 off each month) here: activate DashPass with the card, then mark it activated in your wallet.',
    )
    const lulu = await call(client, 'best_card_for_purchase', {
      merchant: 'lululemon',
    })
    expect(lulu).toContain("if you've enrolled its Lululemon credit")
    const todo = await call(client, 'list_wallet')
    expect(todo).toContain(
      "Activate Chase Sapphire Reserve's Peloton membership, StubHub and viagogo credits with Chase, then mark them activated.",
    )
    expect(todo).toContain(
      'Activate DashPass with Chase Sapphire Reserve for its DoorDash credit, then mark it activated.',
    )
    expect(todo).toContain("Enroll in Amex Platinum's")
  })

  test('a credit the issuer has you opt in to each year says so', async () => {
    const client = await local(
      'cards:\n  - id: chase-united-explorer\n  - id: citi-double-cash\n',
    )
    const uber = await call(client, 'best_card_for_purchase', {
      merchant: 'uber',
    })
    expect(uber).toContain(
      'Has a rideshare and taxis credit ($5 back each month) here: opt in with Chase each year, then mark it opted in.',
    )
    expect(uber).toContain(
      "Or United Explorer, if you've opted in to its rideshare and taxis credit: $5 left this month.",
    )
    const todo = await call(client, 'list_wallet')
    expect(todo).toContain(
      "Opt in to United Explorer's rideshare and taxis credit with Chase each year, then mark it opted in.",
    )
    expect(todo).toContain(
      'rideshare and taxis: opt in each year, then mark it opted in.',
    )
    expect(
      await call(client, 'search_cards', { query: 'united explorer' }),
    ).toContain(
      'statement credit: $5 back each month on rideshare and taxis: opt in each year',
    )
  })

  test('a missing rotating quarter names the issuer that posts it', async () => {
    const out = await call(
      await local('cards:\n  - id: citi-double-cash\n', '2027-07-10'),
      'add_card',
      { cardId: 'chase-freedom-flex' },
    )
    expect(out).toContain(
      "rotating categories for Q3 2027 aren't in earnrate's data yet. An earnrate update adds them once Chase announces them.",
    )
  })

  test('an Instacart credit says to activate Instacart+ once', async () => {
    const explorer = 'cards:\n  - id: chase-united-explorer\n'
    const row = await call(await local(explorer), 'best_card_for_purchase', {
      merchant: 'instacart',
    })
    expect(row).toMatch(
      /\n {5}Has an Instacart credit \(\$10 back each month\) here: activate Instacart\+ with the card, then mark it activated in your wallet\. It isn't counted until then\.\n/,
    )
    expect(row).not.toContain('Needs an active Instacart+')
    const enrolled = await call(
      await local(`${explorer}    enrolled: [instacart]\n`),
      'best_card_for_purchase',
      { merchant: 'instacart' },
    )
    expect(enrolled).toContain(
      'Needs Instacart+: 3 months free, then 25% off $99 a year through 2027.',
    )
    expect(enrolled).not.toContain('activate')
    const search = await call(await local(), 'search_cards', {
      query: 'united explorer',
    })
    expect(search).toContain(
      'statement credit: $10 back each month at Instacart, through Dec 31, 2027: activate Instacart+ first\n',
    )
  })

  test('every card at DoorDash names only shown cards, and no membership card that only ties the last one', async () => {
    const out = await call(
      await local(
        'memberships: [amazon-prime, bofa-rewards-preferred-plus]\nvaluations:\n  MR: 1.7\n  hilton-honors: 0.5\ncards:\n  - id: amex-gold\n',
      ),
      'best_cards_for',
      { merchant: 'doordash' },
    )
    expect(out).toMatch(/\n10\. Venmo Credit Card +3%/)
    expect(out).not.toContain('With a Robinhood Gold membership')
    expect(out).not.toContain("With a Sam's Club membership")
    expect(out).toContain(
      'Assumes DoorDash counts as a restaurant; for Venmo Credit Card, Synchrony names it as one.\n',
    )
    expect(out).not.toContain('Cash+')

    const costco = await call(await local(), 'best_cards_for', {
      merchant: 'costco',
    })
    expect(costco).toMatch(/\n10\. [^\n]* +1\.5%/)
    expect(costco).toContain(
      'With a Robinhood Gold membership, Robinhood Gold Card earns 3%.',
    )
    expect(costco).not.toMatch(/With a [^\n]*1\.5%/)
  })

  test('rates on bookings through one travel site read as one list', async () => {
    const out = await cli(['cards', 'capital one venture'])
    expect(out).toContain(
      'earns: 5x Capital One miles at Capital One Entertainment and on hotels, vacation rentals, car rentals and activities through Capital One Travel (5% back)',
    )
  })

  test('a store code reads as how it usually codes', async () => {
    const out = await call(await local(), 'best_card_for_purchase', {
      merchant: 'costco',
    })
    expect(out).toContain('\nCategory code: usually 5300.')
    expect(out).not.toMatch(/merchant/i)
  })

  test('cards named for one answer say the saved settings that changed it, once', async () => {
    const client = await local(
      'memberships: [amazon-prime, bofa-rewards-preferred-plus]\nvaluations:\n  sofi-rewards: { redemption: sofi-account }\n  MR: 1.7\n  hilton-honors: 0.5\ncards:\n  - id: citi-double-cash\n',
    )
    const gold = [{ cardId: 'amex-gold' }]
    const uber = await call(client, 'best_card_for_purchase', {
      merchant: 'uber eats',
      cards: gold,
    })
    expect(uber).toMatch(/^For the cards named in this conversation\.\n/)
    expect(uber).toContain(
      '\nPoints count at 1.7¢ for Amex Membership Rewards (your saved value).',
    )
    expect(uber.match(/at 1\.7¢ for Amex/g)).toHaveLength(1)
    expect(uber).not.toMatch(/SoFi|Hilton|BofA|Amazon Prime/)
    const bofa = [
      { cardId: 'amex-gold' },
      { cardId: 'bank-of-america-customized-cash-rewards' },
    ]
    const sheet = await call(client, 'cheat_sheet', { cards: bofa })
    expect(sheet).toMatch(
      /^For the cards named in this conversation\. Using your saved memberships \(BofA Rewards Preferred Plus\)\.\n/,
    )
    expect(sheet).toContain(
      'at 1.7¢ for Amex Membership Rewards (your saved value)',
    )
    expect(sheet.match(/Rewards \(your saved value\)/g)).toHaveLength(1)
    expect(sheet).not.toMatch(/Assumes these memberships|Amazon Prime/)
    for (const [name, args] of [
      ['simulate_spending', { cards: gold }],
      ['compare_welcome_offers', { cards: gold, compare: ['amex-platinum'] }],
    ] as const) {
      const out = await call(client, name, args)
      expect(out, name).toMatch(/^For the cards named in this conversation\./m)
      expect(out, name).toContain(
        '\nPoints count at 1.7¢ for Amex Membership Rewards (your saved value).\n',
      )
      expect(out, name).not.toMatch(
        /SoFi Member Rewards at|Hilton Honors points at/,
      )
    }
    const own = await call(client, 'cheat_sheet', {
      cards: bofa,
      memberships: ['bofa-rewards-preferred-plus'],
    })
    expect(own).toMatch(/^For the cards named in this conversation\.\n/)
    expect(own).toContain(
      'at 1.7¢ for Amex Membership Rewards (your saved value)',
    )
    expect(own).toContain(
      'Assumes these memberships: BofA Rewards Preferred Plus.',
    )
  })

  test('saved point values are marked in answers from the saved wallet and every card', async () => {
    const client = await local(
      'valuations:\n  sofi-rewards: { redemption: sofi-account }\n  MR: 1.7\ncards:\n  - id: amex-gold\n  - id: sofi-unlimited-2\n',
    )
    const own = await call(client, 'best_card_for_purchase', {
      merchant: 'whole foods',
    })
    expect(own).toMatch(/^From the wallet file/)
    expect(own).toContain(
      '\nPoints count at 1.7¢ for Amex Membership Rewards; at 1¢ for SoFi Member Rewards (your saved values).',
    )
    const every = await call(client, 'best_cards_for', {
      merchant: 'whole foods',
    })
    expect(every).toContain(
      'at 1.7¢ for Amex Membership Rewards (your saved value)',
    )
    const flat = await call(client, 'best_card_for_purchase', {
      merchant: 'whole foods',
      valuation: 'flat',
    })
    expect(flat).toMatch(
      /\nPoints count at 1¢ for SoFi Member Rewards \(your saved value\)[^;\n]* and Amex Membership Rewards\.\n/,
    )
  })

  test('simulate_spending names the saved point values it counted, from the saved wallet and every card', async () => {
    const client = await local(
      'valuations:\n  sofi-rewards: { redemption: sofi-account }\n  MR: 1.7\ncards:\n  - id: amex-gold\n  - id: sofi-unlimited-2\n',
    )
    const own = await call(client, 'simulate_spending', {
      compareToWallet: true,
    })
    expect(own).toMatch(
      /\n\nPoints count at 1¢ for SoFi Member Rewards; at 1\.7¢ for Amex Membership Rewards \(your saved values\)\.\n$/,
    )
    const every = await call(client, 'simulate_spending', {
      spending: [{ category: 'dining', monthly: 3000 }],
    })
    expect(every).toContain('1. American Express Gold Card')
    expect(every).toMatch(
      /\n\nPoints count at 1\.7¢ for Amex Membership Rewards \(your saved value\)\.\n$/,
    )
    const flat = await call(client, 'simulate_spending', {
      spending: [{ category: 'dining', monthly: 3000 }],
      valuation: 'flat',
    })
    expect(flat).not.toContain('Points count')
    expect(
      await call(client, 'compare_welcome_offers', {
        compare: ['amex-platinum', 'capital-one-venture-x'],
      }),
    ).toMatch(
      /\n\nPoints count at 1¢ for SoFi Member Rewards; at 1\.7¢ for Amex Membership Rewards \(your saved values\)\.\n$/,
    )
  })

  test("compare_welcome_offers names the held cards' saved point values, which every offer's figure counts", async () => {
    const held = await local(
      'valuations:\n  MR: 1.7\ncards:\n  - id: amex-gold\n',
    )
    expect(
      await call(held, 'compare_welcome_offers', {
        compare: ['capital-one-venture-x', 'citi-double-cash'],
      }),
    ).toMatch(
      /\n\nPoints count at 1\.7¢ for Amex Membership Rewards \(your saved value\)\.\n$/,
    )
  })

  test('compare_welcome_offers leaves out a saved currency neither the held nor the compared cards use', async () => {
    const unrelated = await local(
      'valuations:\n  MR: 1.7\ncards:\n  - id: wells-fargo-active-cash\n',
    )
    expect(
      await call(unrelated, 'compare_welcome_offers', {
        compare: ['capital-one-venture-x', 'citi-double-cash'],
      }),
    ).not.toContain('Points count')
  })

  test('a cheat sheet says once, by the first row it reaches, that a rate needs a membership', async () => {
    const wallet =
      'memberships: [bofa-rewards-preferred-plus]\ncards:\n  - id: bank-of-america-customized-cash-rewards\n  - id: citi-double-cash\n'
    const out = await call(await local(wallet), 'cheat_sheet')
    expect(out).toMatch(
      /\n {2}Groceries +Bank of America Customized Cash Rewards Credit Card +2\.5%\n +With your BofA Rewards Preferred Plus tier\.\n/,
    )
    expect(out).toMatch(
      /\n {2}Gas +Bank of America Customized Cash Rewards Credit Card +3\.75%\n {2}Amazon /,
    )
    const printed = await cli(['cheatsheet'], await walletCopy(wallet))
    for (const text of [out, printed])
      expect(
        text.match(/With your BofA Rewards Preferred Plus tier\./g),
      ).toHaveLength(1)
  })

  test('picks from an earlier quarter are named as a quarter', async () => {
    const wallet =
      'cards:\n  - id: usbank-cash-plus\n    chosen:\n      period: 2026-Q3\n      picks:\n        five-percent: [tv-internet-streaming, movie-theaters]\n'
    const out = await call(await local(wallet), 'best_card_for_purchase', {
      merchant: 'Netflix',
    })
    expect(out).toContain(
      "Your chosen categories are set for Q3 2026, not the current period, so chosen-category bonuses don't apply until you update them.",
    )
  })
})

describe('ids for the agent', () => {
  test("list_wallet keeps each card's ids on one line after its words", async () => {
    const out = await call(await local(), 'list_wallet')
    expect(out).not.toMatch(
      /cap key |Credit \(|Spend bonus \(|\(amazon-prime\)/,
    )
    expect(out).toContain(
      '\n  Cap on supermarkets: $0 of $25,000 used for 2026, through Dec 31, 2026.\n',
    )
    expect(out).toContain(
      '\n  ids: cap keys restaurants, us-supermarkets; credits dunkin, uber-cash, dining, resy\n',
    )
    expect(out).toContain(
      '\n  ids: five-percent picks tv-internet-streaming, movie-theaters; two-percent picks gas-ev-charging; cap keys five-percent-combined\n',
    )
    expect(out).toMatch(
      /\nMemberships: Amazon Prime\.\n[^]*\nids: memberships amazon-prime$/,
    )
  })

  test('search_cards names memberships and spend bonuses in words', async () => {
    const client = await local()
    const atmos = await call(client, 'search_cards', {
      query: 'atmos rewards business',
    })
    expect(atmos).not.toMatch(/membership id|\(spend-100k\)/)
    expect(atmos).toMatch(
      /\n {4}ids: memberships bank-of-america-small-business-account; spend bonuses spend-100k, spend-200k$/,
    )
    const robinhood = await call(client, 'search_cards', {
      query: 'robinhood gold',
    })
    expect(robinhood).toContain(
      '\n    needs Robinhood Gold membership ($50 a year)\n',
    )
    expect(robinhood).toMatch(/\n {4}ids: memberships robinhood-gold$/)
  })

  test('rotating quarters read as quarters, and a listed credit by name', async () => {
    expect(periodKeysText(['2027-Q2', '2027-Q3', '2027-Q4'])).toBe('Q2–Q4 2027')
    expect(periodKeysText(['2026-Q4', '2027-Q1', '2027-Q3'])).toBe(
      'Q4 2026, Q1 2027 and Q3 2027',
    )
    const client = await local(
      'cards:\n  - id: amex-platinum\n    enrolled: [hotel]\n  - id: chase-freedom-flex\n',
      LATER,
    )
    const sim = await call(client, 'simulate_spending', {
      cards: [{ cardId: 'chase-freedom-flex' }],
    })
    expect(sim).toMatch(/rotating categories for Q\d–Q4 2027 aren't/)
    expect(sim).not.toMatch(/\d{4}-Q\d/)
    expect(await call(client, 'list_wallet')).toContain(
      "Amex Platinum's credit you use (the hotel credit) counts against its fee: $600 a year.",
    )
  })

  test('set_memberships lists the issuers left out too', async () => {
    const client = await local()
    await call(client, 'set_memberships', { skippedIssuers: ['chase'] })
    expect(
      await call(client, 'set_memberships', {
        memberships: ['amazon-prime'],
      }),
    ).toMatch(
      /^Memberships set to Amazon Prime\. Next-card answers leave out: Chase\./,
    )
  })

  test('set_memberships names the banks back in the banks sentence, never a second "It removed:"', async () => {
    const client = await local()
    await call(client, 'set_memberships', {
      memberships: ['amazon-prime', 'costco'],
      skippedIssuers: ['capital-one', 'chase'],
    })
    expect(
      await call(client, 'set_memberships', { skippedIssuers: ['chase'] }),
    ).toMatch(
      /^Next-card answers now leave out Chase, and include Capital One again\.\n/,
    )
    const cleared = await call(client, 'set_memberships', {
      memberships: ['bofa-rewards-preferred-plus'],
      skippedIssuers: [],
    })
    expect(cleared).toMatch(
      /^Memberships set to BofA Rewards Preferred Plus\. It removed: Amazon Prime and Costco membership\. Next-card answers include every bank again, Chase included\./,
    )
    expect(cleared.split('It removed:')).toHaveLength(2)
  })
})

describe('wallet replies', () => {
  test('list_wallet says which rotating quarter is activated', async () => {
    const client = await local()
    await call(client, 'update_card', {
      cardId: 'chase-freedom-flex',
      activated: ['q4-2026-dining'],
    })
    const out = await call(client, 'list_wallet')
    expect(out).toContain(
      '\n  Activated: Q4 2026 (grocery stores, restaurants and American Red Cross).\n',
    )
    expect(out).not.toMatch(
      /Not activated yet: grocery stores, restaurants and American Red Cross/,
    )
    expect(out).toMatch(/\n {2}ids: [^\n]*activated q4-2026-dining/)
  })

  test('record_purchase names the card by its checkout label', async () => {
    const client = await local()
    await call(client, 'update_card', {
      cardId: 'amex-gold',
      checkoutLabel: 'Gold (test)',
    })
    const out = await call(client, 'record_purchase', {
      cardId: 'amex-gold',
      merchant: 'whole foods',
      amount: 25,
    })
    expect(out).toMatch(
      /^Recorded \$25 on Gold \(test\) toward its supermarkets cap/,
    )
  })

  test('record_purchase says when a late purchase is from a period before the one tracked', async () => {
    const client = await local(
      "cards:\n  - id: amex-gold\n    bonus: { opened: '2026-10-01', spent: 0 }\n    cap_usage:\n      us-supermarkets: { period: '2027', spent: 400 }\n  - id: amex-platinum\n    enrolled: [resy]\n    credit_usage:\n      resy: { period: '2027-Q1', used: 100 }\n  - id: chase-freedom-flex\n    activated: [q4-2026-grocery, q1-2027-grocery]\n    cap_usage:\n      five-percent-quarterly: { period: '2027-Q1', spent: 1450 }\n",
      '2027-01-02',
    )
    const late = (cardId: string, merchant: string) =>
      call(client, 'record_purchase', {
        cardId,
        merchant,
        amount: 30,
        date: '2026-12-31',
      })
    const gold = await late('amex-gold', 'whole foods')
    expect(gold).toMatch(/^Welcome bonus on Amex Gold: \$30 of /)
    expect(gold).toContain(
      "Its cap is already counting 2027, so this purchase from Dec 31, 2026 wasn't added to it.",
    )
    expect(await late('amex-platinum', 'Resy')).toContain(
      "Its Resy credit is already counting Q1 2027, so this purchase from Dec 31, 2026 wasn't added to it.",
    )
    expect(await late('chase-freedom-flex', 'Kroger')).toMatch(
      /^Nothing was recorded: Chase Freedom Flex's cap is already counting Q1 2027, and this purchase is from Dec 31, 2026\.$/m,
    )
  })

  test("update_card names its changes in words and says what's still to do", async () => {
    const out = await call(await local(), 'update_card', {
      cardId: 'amex-gold',
      capSpent: { 'us-supermarkets': 80 },
      enrolled: ['dunkin'],
    })
    expect(out).toContain(
      "$80 already spent on supermarkets this period; now enrolled in the Dunkin' credit.",
    )
    expect(out).not.toContain('Nothing else to set up')
    expect(out).toContain('\nStill on its to-do list:\n')
    expect(out).toMatch(
      /\n- Enroll in Amex Gold's [^\n]*Resy[^\n]* credits with American Express/,
    )
    const done = await call(
      await local('cards:\n  - id: citi-double-cash\n'),
      'update_card',
      { cardId: 'citi-double-cash', checkoutLabel: 'DC' },
    )
    expect(done).not.toMatch(/to-do|Still to set|Nothing else/)
  })

  test('update_card says which credits it newly enrolled', async () => {
    const client = await local(
      'cards:\n  - id: amex-platinum\n    enrolled: [hotel]\n',
    )
    const out = await call(client, 'update_card', {
      cardId: 'amex-platinum',
      enrolled: ['hotel', 'lululemon'],
    })
    expect(out).toMatch(
      /^Updated The Platinum Card from American Express \(amex-platinum\): now enrolled in the Lululemon credit \(the [^)]* credit was already\)\./,
    )
    expect(out).toContain('\nStill on its to-do list:\n')
    const same = await call(client, 'update_card', {
      cardId: 'amex-platinum',
      enrolled: ['hotel', 'lululemon'],
    })
    expect(same).toMatch(
      /: the [^.]* and Lululemon credits were already enrolled\./,
    )
    const fewer = await call(client, 'update_card', {
      cardId: 'amex-platinum',
      enrolled: ['lululemon'],
    })
    expect(fewer).toMatch(
      /^Updated The Platinum Card from American Express \(amex-platinum\): no longer enrolled in the [^.]* credit\./,
    )
    expect(fewer).not.toMatch(/already/)
  })

  test('set_point_values lists every saved value afterwards', async () => {
    const out = await call(await local(), 'set_point_values', {
      values: { UR: 1.5 },
    })
    expect(out).toMatch(
      /^Point values changed: Chase Ultimate Rewards \(UR\) at 1\.5¢\. Point values in the wallet: SoFi Member Rewards at 1¢ \(redeemed into a SoFi account\), Chase Ultimate Rewards \(UR\) at 1\.5¢\./,
    )
  })

  test("set_point_values says when a held card can't use the value yet", async () => {
    const out = await call(
      await local('cards:\n  - id: chase-freedom-unlimited\n'),
      'set_point_values',
      { values: { UR: 1.5 } },
    )
    expect(out).toContain(
      'Chase Freedom Unlimited counts as cash back at 1¢: your saved 1.5¢ for Chase Ultimate Rewards (UR) needs',
    )
    expect(
      await call(await local(), 'set_point_values', { values: { UR: 1.5 } }),
    ).not.toContain('counts as cash back')
  })

  test('set_card_history says what it replaced', async () => {
    const client = await local()
    expect(
      await call(client, 'set_card_history', {
        pastCards: [
          {
            cardId: 'chase-sapphire-reserve',
            opened: '2020-01',
            closed: '2023-05',
            bonusReceived: '2020-03',
          },
        ],
      }),
    ).toMatch(
      /^Card history set to Chase Sapphire Reserve \(opened Jan 2020, closed May 2023, bonus posted Mar 2020\)\. There was no card history before\./,
    )
    expect(
      await call(client, 'set_card_history', {
        pastCards: [{ cardId: 'amex-platinum' }],
      }),
    ).toContain(
      'It replaced the earlier history: Chase Sapphire Reserve (opened Jan 2020, closed May 2023, bonus posted Mar 2020).',
    )
    expect(await call(client, 'set_card_history', { pastCards: [] })).toMatch(
      /^Card history cleared; it had The Platinum Card from American Express\./,
    )
  })

  test('delete_wallet says how to reconnect another wallet', async () => {
    const out = await call(await hosted(), 'delete_wallet', {
      confirm: true,
      cards: 0,
    })
    expect(out).toContain('start a new wallet')
    expect(out).toContain('recovery code')
    expect(out).toContain(
      "typed only on earnrate's sign-in page, never in this chat",
    )
    expect(out).toMatch(
      /^Deleted the saved wallet \(no cards, nothing else saved\) and its recovery code/,
    )
  })

  test('delete_wallet says what it deleted', async () => {
    const client = await hosted(
      JSON.stringify({
        version: 1,
        memberships: ['amazon-prime'],
        valuations: {},
        cards: [{ id: 'citi-double-cash', cap_usage: {}, activated: [] }],
      }),
    )
    const out = await call(client, 'delete_wallet', {
      confirm: true,
      cards: 1,
      saved: 1,
    })
    expect(out).toMatch(
      /^Deleted the saved wallet \(1 card, Amazon Prime\) and its recovery code,/,
    )
  })

  test('list_wallet says when there is nothing to do', async () => {
    const client = await local('cards:\n  - id: citi-double-cash\n')
    expect(await call(client, 'list_wallet')).toMatch(
      /\nTo do now: nothing right now\.\n\n- Citi Double Cash Card/,
    )
    const empty = await call(await local('cards: []\n'), 'list_wallet')
    expect(empty).not.toContain('To do now')
  })

  test("add_card says a card needs a membership that isn't saved, and saves none", async () => {
    const client = await local('cards: []\n')
    const out = await call(client, 'add_card', {
      cardId: 'robinhood-gold-card',
    })
    expect(out).not.toContain('Nothing else to set up for it.')
    expect(out).toContain(
      "Robinhood Gold Card needs a Robinhood Gold membership ($50 a year), which isn't saved.",
    )
    expect(out).toContain('save it with set_memberships so it stays saved.')
    expect(out).toMatch(/\nids: memberships robinhood-gold$/)
    expect(await call(client, 'list_wallet')).toContain(
      'Memberships: none saved.',
    )
  })
})

// Words where the user reads, never earnrate's internal ids: a rule, cap,
// credit, spend bonus, pick or category id, or a store's or membership's.
// Allowed, for the agent's next call: a line that starts "ids:" and a card
// id in parentheses after the card's name ("American Express Gold Card
// (amex-gold)").
describe('answers never show internal ids', () => {
  const ids = new Set<string>()
  const add = (id: string) => {
    if (/[-._]/.test(id)) ids.add(id)
  }
  for (const card of catalog.cards) {
    for (const r of card.rules) add(r.id)
    for (const c of card.caps) add(c.id)
    for (const c of card.credits) add(c.id)
    for (const m of card.milestones) add(m.id)
    for (const n of card.free_nights) add(n.id)
    for (const c of card.choices) {
      add(c.id)
      for (const o of Object.keys(c.options)) add(o)
    }
  }
  for (const c of catalog.categories) add(c.id)
  for (const m of catalog.memberships) add(m.id)
  for (const m of [...catalog.merchants.seed, ...catalog.merchants.overrides])
    add(m.id)
  const cardIds = new Set(catalog.cards.map((c) => c.id))
  const ID = /[a-z0-9]+(?:[-._][a-z0-9]+)+/g

  const IDS_LINE = /^ *ids: .*$/gm
  const AFTER_NAME = /([A-Za-z+&'’)]) \(([a-z0-9]+(?:-[a-z0-9]+)+)\)/g

  function shownIds(out: string): string[] {
    const rest = out
      .replace(/https?:\/\/\S+/g, '')
      .replace(/\/\S+\.yaml/g, '')
      .replace(IDS_LINE, ' ')
      .replace(AFTER_NAME, (all, before: string, id: string) =>
        cardIds.has(id) ? before : all,
      )
    return [...rest.matchAll(ID)]
      .map((m) => m[0])
      .filter((id) => ids.has(id) || cardIds.has(id))
  }

  test('the guard catches an id where words belong', () => {
    expect(
      shownIds('$80 already spent on us-supermarkets this period'),
    ).toEqual(['us-supermarkets'])
    expect(shownIds('activated: q4-2026-dining')).toEqual(['q4-2026-dining'])
    expect(shownIds('Ranks grocery.supermarket here.')).toEqual([
      'grocery.supermarket',
    ])
    expect(shownIds('American Express Gold Card (amex-gold)')).toEqual([])
    expect(shownIds('Use amex-gold here.')).toEqual(['amex-gold'])
    expect(shownIds('amex-gold: American Express Gold Card')).toEqual([
      'amex-gold',
    ])
    expect(shownIds('Cap on supermarkets (cap key us-supermarkets).')).toEqual([
      'us-supermarkets',
    ])
    expect(shownIds('  ids: caps us-supermarkets; credits dunkin')).toEqual([])
  })

  test('over the example wallet and a few named cards', async () => {
    const client = await local(undefined, LATER)
    const cards = [
      { cardId: 'chase-sapphire-preferred' },
      { cardId: 'bank-of-america-customized-cash-rewards' },
      { cardId: 'robinhood-gold-card' },
    ]
    const calls: [string, Record<string, unknown>][] = [
      ['list_wallet', {}],
      ['best_card_for_purchase', { merchant: 'whole foods', amount: 80 }],
      ['best_card_for_purchase', { merchant: 'costco' }],
      ['best_card_for_purchase', { merchant: 'caterer', cards }],
      ['best_card_for_purchase', { merchant: 'pay my taxes' }],
      ['best_cards_for', { merchant: 'groceries' }],
      ['best_cards_for', { category: 'grocery.supermarket' }],
      ['best_cards_for', { merchant: 'Lululemon' }],
      ['best_cards_for', { merchant: 'pay my taxes' }],
      ['cheat_sheet', {}],
      ['cheat_sheet', { everyCard: true }],
      ['cheat_sheet', { cards }],
      ['compare_welcome_offers', {}],
      [
        'compare_welcome_offers',
        { compare: ['chase-sapphire-preferred', 'capital-one-venture-x'] },
      ],
      ['simulate_spending', {}],
      ['simulate_spending', { cards }],
      ['resolve_merchant', { merchant: 'whole foods' }],
      ['search_cards', { query: 'robinhood gold' }],
      ['search_cards', { query: 'atmos rewards business' }],
      ['search_cards', { query: 'freedom flex' }],
      ['search_cards', { query: 'cash+' }],
      ['add_card', { cardId: 'robinhood-gold-card' }],
      ['add_card', { cardId: 'amex-platinum' }],
      ['add_card', { cardId: 'bank-of-america-customized-cash-rewards' }],
      [
        'update_card',
        {
          cardId: 'amex-gold',
          capSpent: { 'us-supermarkets': 80 },
          enrolled: ['dunkin', 'resy'],
          creditUsed: { 'uber-cash': 5 },
          skippedCredits: ['dining'],
        },
      ],
      [
        'update_card',
        { cardId: 'chase-freedom-flex', activated: ['q4-2026-dining'] },
      ],
      [
        'record_purchase',
        { cardId: 'amex-gold', merchant: 'whole foods', amount: 25 },
      ],
      ['set_point_values', { values: { UR: 1.5 } }],
      ['set_memberships', { memberships: ['amazon-prime'] }],
      [
        'set_card_history',
        { pastCards: [{ cardId: 'chase-sapphire-reserve' }] },
      ],
      ['list_wallet', {}],
    ]
    const found: string[] = []
    for (const [name, args] of calls) {
      const out = await call(client, name, args)
      for (const id of shownIds(out))
        found.push(`${name} ${JSON.stringify(args)}: ${id}`)
    }
    expect(found).toEqual([])
  })
})

test("a card's own name ending in s takes the plain apostrophe in the stale-picks line", async () => {
  const catalog = await loadCatalog()
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: 'usbank-cash-plus',
        checkout_label: 'Streaming Rewards',
        chosen: {
          period: '2026-Q4',
          picks: {
            'five-percent': ['tv-internet-streaming', 'movie-theaters'],
            'two-percent': ['gas-ev-charging'],
          },
        },
      },
    ],
  })
  expect(
    stalePicksText(catalog, wallet, 'usbank-cash-plus', '2026-09-15'),
  ).toMatch(/^Nothing was recorded: Streaming Rewards' category picks/)
})
