import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { FileWalletStore } from '../src/data/file-store.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { JsonWalletStore, type WalletStore } from '../src/data/store.ts'
import { billsAudit } from '../src/engine/bills.ts'
import { cardDetails } from '../src/engine/card-details.ts'
import { cheatSheet } from '../src/engine/cheat-sheet.ts'
import { checklistRows } from '../src/engine/checklist.ts'
import { easyMode } from '../src/engine/easy-mode.ts'
import { ALL_PERSONAL_CARDS } from '../src/engine/explore.ts'
import { keepOrReplace } from '../src/engine/keep-or-replace.ts'
import { currentPicks } from '../src/engine/link-codes.ts'
import { decodeMove, encodeMove } from '../src/engine/move-link.ts'
import { compareOffers } from '../src/engine/offers.ts'
import { recommend } from '../src/engine/recommend.ts'
import { bookPurchase } from '../src/engine/record.ts'
import { renewalCheck } from '../src/engine/renewal.ts'
import { setupNotes } from '../src/engine/setup.ts'
import { simulateAdditions, typicalSpendLines } from '../src/engine/simulate.ts'
import { tripPlan } from '../src/engine/trip.ts'
import { walletOn } from '../src/engine/wallet-on.ts'
import type { CardInput } from '../src/engine/wallet-change.ts'
import { walletScoreInput } from '../src/engine/wallet-score.ts'
import { walletSummary } from '../src/engine/wallet-summary.ts'
import { whoPays } from '../src/engine/who-pays.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import { purchase } from './golden/fixtures.ts'
import { memoryBackend } from './helpers.ts'

const catalog = await loadCatalog()
const ID = 'usbank-cash-plus'
const lines = typicalSpendLines(catalog)
const wallet = WalletSchema.parse({
  version: 1,
  cards: [
    { id: 'chase-sapphire-preferred', opened: '2024-04-20' },
    {
      id: ID,
      chosen: {
        period: '2027-Q1',
        picks: { 'five-percent': ['fast-food', 'movie-theaters'] },
      },
      next_chosen: {
        period: '2027-Q2',
        picks: {
          'five-percent': ['gyms-fitness', 'home-utilities'],
          'two-percent': ['restaurants'],
        },
        starts: { 'two-percent': '2027-04-02' },
      },
    },
  ],
})
const DAYS = ['2027-03-31', '2027-04-01', '2027-04-02', '2027-07-01']

const ANSWERS: [string, (w: Wallet, day: string) => unknown][] = [
  [
    'a store',
    (w, date) => recommend(catalog, w, purchase('Taco Bell', { date })),
  ],
  [
    'a store, with what could change it',
    (w, date) =>
      recommend(
        catalog,
        w,
        purchase('Planet Fitness', { date, amount: 40 }),
        undefined,
        { checkSettled: true },
      ),
  ],
  ['cheat sheet', (w, day) => cheatSheet(catalog, w, day)],
  ['wallet', (w, day) => walletSummary(catalog, w, day)],
  ['to-do', (w, day) => checklistRows(catalog, w, day)],
  [
    'setup notes',
    (w, day) => w.cards.map((held) => setupNotes(catalog, w, held, day)),
  ],
  [
    'a year of spending',
    (w, start) =>
      simulateAdditions(catalog, w, lines, {
        start,
        filters: { ...ALL_PERSONAL_CARDS, issuer: 'citi' },
        memberships: [],
        valuations: {},
      }),
  ],
  [
    'renewal',
    (w, day) => {
      const card = catalog.cards.find((c) => c.id === w.cards[0]?.id)
      return card && renewalCheck(catalog, w, card, day)
    },
  ],
  [
    'keep or replace',
    (w, day) => keepOrReplace(catalog, w, 'chase-sapphire-preferred', day),
  ],
  [
    'bills',
    (w, date) =>
      billsAudit(
        catalog,
        w,
        [
          { merchant: 'netflix', category: null, monthly: 20 },
          { merchant: null, category: 'utilities', monthly: 150 },
        ],
        { date },
      ),
  ],
  [
    'a link',
    (w, day) =>
      w.cards.map((held) => {
        const card = catalog.cards.find((c) => c.id === held.id)
        return card && currentPicks(card, held, day)
      }),
  ],
  ['score', (w, day) => walletScoreInput(catalog, w, day)],
  [
    'easy mode',
    (w, start) => easyMode(catalog, w, { start, lines, basis: 'typical' }),
  ],
  [
    'who pays',
    (w, today) =>
      whoPays(
        catalog,
        {
          purchase: purchase('Planet Fitness', { date: today, amount: 40 }),
          merchant: resolvePlace(catalog, 'Planet Fitness', null),
          travelSites: false,
        },
        w,
        ['citi-double-cash'],
        today,
      ),
  ],
  [
    'card details',
    (w, day) =>
      cardDetails(catalog, [ID, 'chase-sapphire-preferred'], w, day, {
        feeWorth: true,
      }),
  ],
  [
    'next card',
    (w, day) =>
      compareOffers(
        catalog,
        w,
        {
          ...ALL_PERSONAL_CARDS,
          includeHeld: false,
          only: ['citi-double-cash'],
        },
        day,
      ),
  ],
  [
    'a trip',
    (w, today) => tripPlan(catalog, { wallet: w, country: 'US', today }),
  ],
]

describe('answers use the picks in force on their date', () => {
  test.each(ANSWERS)('%s', (_name, answer) => {
    for (const day of DAYS) {
      const now = walletOn(catalog, wallet, day)
      expect(answer(wallet, day), day).toEqual(answer(now, day))
    }
  })
})

const rateAt = (merchant: string, date: string, w = wallet) =>
  recommend(catalog, w, purchase(merchant, { date })).ranked.find(
    (r) => r.cardId === ID,
  )?.effectiveReturnPct

test('the 5% moves on April 1, and the late 2% on April 2', () => {
  const rates = (merchant: string) => DAYS.map((d) => rateAt(merchant, d))
  expect(rates('Taco Bell')).toEqual([5, 1, 1, 1])
  expect(rates('Olive Garden')).toEqual([1, 1, 2, 1])
  expect(rates('Planet Fitness')).toEqual([1, 5, 5, 1])
})

test('after the quarter ends, a year is counted with its picks, not older ones', () => {
  const [sapphire, cash] = wallet.cards
  const { next_chosen, ...rest } = cash ?? { id: ID }
  const latest = WalletSchema.parse({
    ...wallet,
    cards: [
      sapphire,
      {
        ...rest,
        chosen: { period: '2027-Q2', picks: next_chosen?.picks },
      },
    ],
  })
  for (const [name, answer] of ANSWERS)
    expect(answer(wallet, '2027-07-01'), name).toEqual(
      answer(latest, '2027-07-01'),
    )
})

test('a link never brings back a set older than picks it leaves out', () => {
  const picks = { 'five-percent': ['fast-food'] }
  const next_chosen = { period: '2027-Q1', picks }
  const cash = {
    id: ID,
    chosen: { period: '2027-Q2', picks: { 'five-percent': ['cell-phone'] } },
    next_chosen,
  }
  const linked = (day: string) => {
    const mine = WalletSchema.parse({ cards: [cash] })
    const read = decodeMove(catalog, encodeMove(catalog, mine, day))
    if (!read.ok) throw new Error(read.message)
    return read.link.wallet.cards[0]
  }
  expect(linked('2027-06-30')).toMatchObject(cash)
  expect(linked('2027-07-01')).not.toHaveProperty('next_chosen')
})

test('an answer asked in March about a day in April uses April’s picks', () => {
  expect(rateAt('Planet Fitness', '2027-04-03')).toBe(5)
})

const YAML = `# mine
version: 1
cards:
  - id: chase-sapphire-preferred
  - id: usbank-cash-plus # blue
    chosen:
      period: 2027-Q1 # January to March
      picks:
        five-percent: [fast-food, movie-theaters]
    # chosen at the bank Mar 1
    next_chosen: # set early
      period: 2027-Q2
      picks:
        # the family plan
        five-percent: [gyms-fitness, home-utilities] # ours
        two-percent: [restaurants] # lunch
      starts:
        two-percent: 2027-04-02 # late
    checkout_label: Cash+ # on the phone
memberships: [] # none
`

const fileStore = async (yaml = YAML) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-on-'))
  const file = path.join(dir, 'wallet.yaml')
  await writeFile(file, yaml)
  return { file, store: new FileWalletStore(catalog, file) }
}
const STORES: [string, () => Promise<WalletStore>][] = [
  ['a wallet file', async () => (await fileStore()).store],
  [
    'an account wallet',
    async () => {
      const w = await (await fileStore()).store.load()
      const backend = memoryBackend(JSON.stringify(w))
      return new JsonWalletStore(catalog, backend, 'your saved wallet')
    },
  ],
]

describe.each(STORES)('in %s', (_name, make) => {
  test('a purchase counts by the picks on its own date, recorded in any order', async () => {
    const store = await make()
    const before = await store.load()
    const record = async (merchant: string, date: string) => {
      const result = await store.record(
        { cardId: ID, merchant, amount: 100, date, channel: null },
        resolvePlace(catalog, merchant, null),
      )
      if (!result.ok) throw new Error(result.error)
      return result.cap
    }
    // Entered in April for a day in March.
    expect(await record('Taco Bell', '2027-03-31')).toMatchObject({
      period: '2027-Q1',
      after: 100,
    })
    expect(await record('Planet Fitness', '2027-03-31')).toBeNull()
    expect(await record('Planet Fitness', '2027-04-01')).toMatchObject({
      period: '2027-Q2',
      before: 0,
      after: 100,
    })
    expect(await record('Taco Bell', '2027-04-01')).toBeNull()
    const after = await store.load()
    const [was, now] = [before, after].map((w) =>
      w?.cards.find((c) => c.id === ID),
    )
    expect(now?.chosen).toEqual(was?.chosen)
    expect(now?.next_chosen).toEqual(was?.next_chosen)
  })
})

test('booking a purchase hands back the saved picks, not that day’s', () => {
  const booked = bookPurchase(catalog, wallet, {
    cardId: ID,
    merchant: 'Planet Fitness',
    amount: 10,
    date: '2027-04-01',
    channel: null,
  })
  expect(booked.cap?.after).toBe(10)
  const { cap_usage: _, ...rest } = booked.wallet.cards[1] ?? {}
  const { cap_usage: __, ...was } = wallet.cards[1] ?? {}
  expect(rest).toEqual(was)
})

const changed = async (
  input: Omit<CardInput, 'id'>,
  today: string,
  yaml = YAML,
) => {
  const { file, store } = await fileStore(yaml)
  const result = await store.updateCard({ id: ID, ...input }, today)
  if (!result.ok) throw new Error(result.error)
  expect(await loadWallet(file)).toEqual(result.wallet)
  return readFile(file, 'utf8')
}

describe('saving next picks in a wallet file', () => {
  test('changes only what was picked', async () => {
    expect(
      await changed(
        { nextPicks: { 'two-percent': ['grocery-stores'] } },
        '2027-03-31',
      ),
    ).toBe(
      YAML.replace('[restaurants] # lunch', '[grocery-stores] # lunch').replace(
        '2027-04-02 # late',
        '2027-04-05 # late',
      ),
    )
  })

  test('clearing one choice drops its lines, and the start days with it', async () => {
    expect(
      await changed({ nextPicks: { 'two-percent': [] } }, '2027-03-31'),
    ).toBe(
      YAML.replace('        two-percent: [restaurants] # lunch\n', '').replace(
        '      starts:\n        two-percent: 2027-04-02 # late\n',
        '',
      ),
    )
  })

  test('clearing every choice drops the field', async () => {
    const text = await changed(
      { nextPicks: { 'five-percent': [], 'two-percent': [] } },
      '2027-03-31',
    )
    expect(text).not.toContain('next_chosen')
    expect(text).toContain('# chosen at the bank Mar 1\n')
    expect(text).toContain('    checkout_label: Cash+ # on the phone\n')
  })

  test('the first ones go after the card’s last line', async () => {
    const plain = 'cards:\n  - id: usbank-cash-plus # blue\n  - id: amex-gold\n'
    expect(
      await changed(
        { nextPicks: { 'five-percent': ['cell-phone'] } },
        '2027-03-30',
        plain,
      ),
    ).toBe(
      `cards:
  - id: usbank-cash-plus # blue
    next_chosen:
      period: 2027-Q2
      picks:
        five-percent: [cell-phone]
      starts:
        five-percent: 2027-04-02
  - id: amex-gold
`,
    )
  })

  test('for the quarter after, this quarter’s move into its own field', async () => {
    const text = await changed(
      { nextPicks: { 'five-percent': ['fast-food'] } },
      '2027-05-20',
    )
    expect(text).toContain(`    chosen:
      period: 2027-Q2 # January to March
      picks:
        five-percent: [gyms-fitness, home-utilities]
        two-percent: [restaurants]
    # chosen at the bank Mar 1
    next_chosen: # set early
      period: 2027-Q3
      picks:
        # the family plan
        five-percent: [fast-food] # ours
    checkout_label: Cash+ # on the phone
`)
  })

  test('picks for this quarter on its first day keep a late one waiting', async () => {
    const text = await changed(
      { picks: { 'five-percent': ['cell-phone'] } },
      '2027-04-01',
    )
    expect(text).toContain('        five-percent: [cell-phone]\n')
    expect(text).toContain(`    next_chosen: # set early
      period: 2027-Q2
      picks:
        # the family plan
        two-percent: [restaurants] # lunch
      starts:
        two-percent: 2027-04-02 # late
`)
  })

  test.each([
    [
      'inline',
      'cards:\n  - id: usbank-cash-plus\n    next_chosen: { period: 2027-Q2, picks: { two-percent: [restaurants] } } # early\n',
    ],
    [
      'as lists',
      'cards:\n  - id: usbank-cash-plus\n    next_chosen:\n      picks:\n        two-percent:\n          - restaurants\n        five-percent:\n          - fast-food\n          - cell-phone\n      period: 2027-Q2\n',
    ],
    [
      'with inline picks',
      'cards:\n  - id: usbank-cash-plus\n    next_chosen:\n      period: 2027-Q2\n      picks: { two-percent: [restaurants] }\n      starts: { two-percent: 2027-04-02 }',
    ],
  ])('written %s, they can still be changed', async (_name, yaml) => {
    for (const nextPicks of [
      { 'five-percent': ['gyms-fitness'] },
      { 'two-percent': ['grocery-stores'], 'five-percent': [] },
      { 'two-percent': [], 'five-percent': ['gyms-fitness', 'cell-phone'] },
    ])
      await changed({ nextPicks }, '2027-03-30', yaml)
  })
})
