import { describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import {
  catalogCheatSheet,
  cheatSheet,
  EVERYDAY_PURCHASES,
  quickPickText,
  walletSheetAnswers,
  type CheatSheetRow,
} from '../src/engine/cheat-sheet.ts'
import { EPSILON } from '../src/engine/compare.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { effectiveMemberships } from '../src/engine/memberships.ts'
import { VALUATION_PROFILES } from '../src/engine/profiles.ts'
import { ABROAD, recommend } from '../src/engine/recommend.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import { answer, useCatalog } from '../ios/engine/entry.ts'
import { EXAMPLE_WALLET } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)

const TODAY = '2026-12-06'
const NEXT_QUARTER = '2027-02-15'
const NINE = [
  'amex-gold',
  'amex-blue-cash-preferred',
  'amex-platinum',
  'chase-sapphire-preferred',
  'chase-freedom-unlimited',
  'chase-prime-visa',
  'usbank-cash-plus',
  'citi-my-best-buy-visa',
  'sofi-unlimited-2',
]
const MEMBERSHIPS = ['amazon-prime', 'costco', 'bofa-rewards-preferred-honors']

type Case = { name: string; date: string; wallet: Wallet }

const own = (
  name: string,
  cards: (string | Record<string, unknown>)[],
  extra: { valuations?: Record<string, number>; memberships?: string[] } = {},
  date = TODAY,
): Case => ({
  name,
  date,
  wallet: WalletSchema.parse({
    cards: cards.map((c) => (typeof c === 'string' ? { id: c } : c)),
    ...extra,
  }),
})

const CASES: Case[] = [
  ...catalog.cards.map((card) => own(card.id, [card.id])),
  own('nine cards', NINE),
  own('nine cards, points-heavy', NINE, {
    valuations: VALUATION_PROFILES['points-heavy'],
  }),
  own('nine cards, flat', NINE, { valuations: VALUATION_PROFILES.flat }),
  own('nine cards, memberships', NINE, { memberships: MEMBERSHIPS }),
  own('nine cards, Q1 2027', NINE, {}, NEXT_QUARTER),
  {
    name: 'wallet.example.yaml',
    date: TODAY,
    wallet: await loadWallet(EXAMPLE_WALLET),
  },
  own(
    'Freedom Flex and Discover it, Q1 2027',
    ['chase-freedom-flex', 'discover-it-cash-back'],
    {},
    NEXT_QUARTER,
  ),
  own(
    'Amex Platinum, Sapphire Reserve, Costco Visa, Double Cash, MR 1.7',
    [
      'amex-platinum',
      'chase-sapphire-reserve',
      'citi-costco-anywhere-visa',
      'citi-double-cash',
    ],
    { valuations: { MR: 1.7 } },
  ),
  own('Freedom Unlimited and Savor', [
    'chase-freedom-unlimited',
    'capital-one-savor',
  ]),
  own('Sapphire Preferred with a welcome bonus open, and Freedom Unlimited', [
    { id: 'chase-sapphire-preferred', bonus: { opened: '2026-11-16' } },
    'chase-freedom-unlimited',
  ]),
  own('Freedom Unlimited with a welcome bonus open, and Savor', [
    { id: 'chase-freedom-unlimited', bonus: { opened: '2026-11-16' } },
    'capital-one-savor',
  ]),
  own('Blue Cash Preferred with a welcome bonus open, and Double Cash', [
    { id: 'amex-blue-cash-preferred', bonus: { opened: '2026-11-20' } },
    'citi-double-cash',
  ]),
  own('Seven cards, Southwest Performance Business working on its bonus', [
    'citi-aadvantage-platinum-select',
    'amex-marriott-bonvoy-business',
    {
      id: 'chase-southwest-performance-business',
      bonus: { opened: '2026-11-10', spent: 1200 },
    },
    'capital-one-quicksilverone',
    'amex-delta-skymiles-platinum',
    'chase-ink-business-preferred',
    'bilt-palladium',
  ]),
]

const SEVERAL = new Set(
  CASES.filter((c) => c.wallet.cards.length > 1).map((c) => c.name),
)

const EVERY_CARD = [
  { name: 'every card', valuations: {}, memberships: [] as string[] },
  {
    name: 'every card, points-heavy',
    valuations: VALUATION_PROFILES['points-heavy'],
    memberships: [],
  },
  { name: 'every card, memberships', valuations: {}, memberships: MEMBERSHIPS },
]

const keys = (surfaces: string[], wallet: string, rows: string[]) =>
  surfaces.flatMap((s) => rows.map((r) => `${s} · ${wallet} · ${r}`))

// Disagreements waiting on a decision or a merge, by surface · wallet · row.
const KNOWN: { name: string; why: string; keys: string[] }[] = [
  {
    name: 'welcome bonus takes the tap',
    why: 'The answer picks the card working on its welcome bonus (abroad too, when the best earner also charges a foreign fee) where it earns less; the row keeps the best earner for the quarter. Where they earn exactly the same, the row names the bonus card too.',
    keys: [
      ...keys(
        ['search', 'iPhone'],
        'Sapphire Preferred with a welcome bonus open, and Freedom Unlimited',
        ['Groceries', 'Amazon', 'Costco', 'Drugstores', 'Everything else'],
      ),
      ...keys(
        ['search', 'iPhone'],
        'Freedom Unlimited with a welcome bonus open, and Savor',
        ['Groceries', 'Hotels', 'Streaming (Netflix)'],
      ),
      ...keys(
        ['search', 'iPhone'],
        'Blue Cash Preferred with a welcome bonus open, and Double Cash',
        [
          'Dining',
          'Amazon',
          'Flights & travel',
          'Hotels',
          'Drugstores',
          'Everything else',
        ],
      ),
      ...keys(
        ['search'],
        'Blue Cash Preferred with a welcome bonus open, and Double Cash',
        ['Abroad'],
      ),
    ],
  },
]
const KNOWN_KEYS = new Set(KNOWN.flatMap((k) => k.keys))

type Said = { cardId: string | null; pct: number | null; via: boolean }

const said = (row: CheatSheetRow): Said => ({
  cardId: row.cardId,
  pct: row.effectiveReturnPct,
  via: row.via !== undefined,
})

const text = (s: Said) =>
  s.cardId === null
    ? 'no card'
    : `${s.cardId}${s.pct === null ? '' : ` ${String(s.pct)}%`}${s.via ? ' through its travel site' : ''}`

function differs(row: Said, tap: Said): boolean {
  if (row.cardId !== tap.cardId || row.via !== tap.via) return true
  if (row.pct === null || tap.pct === null) return row.pct !== tap.pct
  return Math.abs(row.pct - tap.pct) > EPSILON
}

const namesSite = (pick: object | null) =>
  pick !== null &&
  'site' in pick &&
  pick.site !== null &&
  pick.site !== undefined

const searchOf = (i: number) => {
  const item = EVERYDAY_PURCHASES[i]
  return item
    ? { query: quickPickText(item), abroad: false }
    : { query: 'Everything else', abroad: true }
}

function disagreements(): Map<string, string> {
  const found = new Map<string, string>()
  const note = (key: string, row: Said, tap: Said) => {
    if (differs(row, tap))
      found.set(key, `row says ${text(row)}, tap shows ${text(tap)}`)
  }
  for (const { name, date, wallet } of CASES) {
    cheatSheet(catalog, wallet, date).rows.forEach((row, i) => {
      const { query, abroad } = searchOf(i)
      const rec = recommend(
        catalog,
        wallet,
        {
          merchant: query,
          amount: null,
          channel: null,
          date,
          country: abroad ? ABROAD : 'US',
          payment: null,
        },
        resolvePlace(catalog, query, null),
        { today: date, travelSites: true },
      )
      const top = rec.ranked.find((r) => r.cardId === rec.decision?.cardId)
      note(`search · ${name} · ${row.label}`, said(row), {
        cardId: top?.cardId ?? null,
        pct: top?.effectiveReturnPct ?? null,
        via: top?.through !== undefined,
      })
      if (abroad || !SEVERAL.has(name)) return
      const pick = answer({ query, wallet, today: date }).pick
      note(
        `iPhone · ${name} · ${row.label}`,
        { ...said(row), pct: null },
        {
          cardId: pick?.cardId ?? null,
          pct: null,
          via: namesSite(pick),
        },
      )
    })
  }
  for (const { name, valuations, memberships } of EVERY_CARD) {
    const options = {
      filters: ALL_PERSONAL_CARDS,
      memberships: effectiveMemberships(catalog, memberships, []),
      valuations,
      savedValues: [],
    }
    catalogCheatSheet(catalog, TODAY, options).rows.forEach((row, i) => {
      const { query, abroad } = searchOf(i)
      const top = exploreCards(
        catalog,
        {
          merchant: query,
          category: null,
          amount: null,
          channel: null,
          date: TODAY,
          country: abroad ? ABROAD : 'US',
          payment: null,
        },
        { ...options, travelSites: true },
        resolvePlace(catalog, query, null),
      ).ranked[0]
      note(`search · ${name} · ${row.label}`, said(row), {
        cardId: top?.cardId ?? null,
        pct: top?.effectiveReturnPct ?? null,
        via: top?.through !== undefined,
      })
    })
  }
  return found
}

describe('a cheat-sheet row and the answer its tap or search opens', () => {
  const found = disagreements()

  test('name the same card, rate and travel site', () => {
    const unexpected = [...found]
      .filter(([key]) => !KNOWN_KEYS.has(key))
      .map(([key, detail]) => `${key}: ${detail}`)
    expect(unexpected).toEqual([])
  })

  test('every known disagreement still happens', () => {
    expect([...KNOWN_KEYS].filter((key) => !found.has(key))).toEqual([])
  })
})

test('wallet sheet answers retain the selected route for direct, site and abroad rows', () => {
  const { wallet } = own('Amex Gold', ['amex-gold'])
  const { sheet, answers } = walletSheetAnswers(catalog, wallet, TODAY)
  expect(answers.map((a) => a.row)).toEqual(sheet.rows)
  expect(answers.find((a) => a.row.label === 'Flights & travel')).toMatchObject(
    {
      country: 'US',
      winner: { cardId: 'amex-gold', matchedRule: 'flights' },
      recommendation: {
        merchant: { category: 'travel.flights', merchantId: null },
      },
    },
  )
  expect(answers.find((a) => a.row.label === 'Hotels')).toMatchObject({
    country: 'US',
    winner: { cardId: 'amex-gold', matchedRule: 'prepaid-hotels-amex-travel' },
    recommendation: {
      merchant: {
        merchantId: 'amex-travel-hotels',
        category: 'travel',
        channel: null,
      },
    },
  })
  expect(answers.find((a) => a.row.label === 'Abroad')).toMatchObject({
    country: ABROAD,
    winner: { cardId: 'amex-gold', matchedRule: null },
    recommendation: { merchant: { category: 'other', merchantId: null } },
  })
})

test('wallet sheet answers expose the sheet winner even when the recommendation picks another bonus card', () => {
  const { wallet } = own('Bonus below ordinary rate', [
    { id: 'amex-blue-cash-preferred', bonus: { opened: '2026-11-20' } },
    'citi-double-cash',
  ])
  expect(
    walletSheetAnswers(catalog, wallet, TODAY).answers.find(
      (a) => a.row.label === 'Dining',
    ),
  ).toMatchObject({
    row: { cardId: 'citi-double-cash' },
    winner: { cardId: 'citi-double-cash' },
    recommendation: { decision: { cardId: 'amex-blue-cash-preferred' } },
  })
})
