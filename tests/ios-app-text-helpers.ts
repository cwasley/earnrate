import { expect } from 'vitest'
import {
  answer,
  arrival,
  bestSetups,
  bigPurchase,
  bills,
  bonusRulesScreen,
  bonusWidget,
  brief,
  cardFeeCheck,
  feeCheckView,
  cardIndex,
  cardPage,
  cards,
  easyModeScreen,
  easyWallet,
  easyWidget,
  cardSettings,
  compareCards,
  dayOneOffer,
  dayOneScreen,
  comparePicker,
  logPurchase,
  nearby,
  nextCard,
  pastCards,
  protection,
  reminders,
  removal,
  setup,
  travel,
  useApplePoi,
  useCatalog,
  usePlaceWords,
  walletCards,
  walletHome,
  walletPass,
  walletSettings,
  restoreOffer,
  walletCopy,
  mySpending,
  applyLogged,
  preview,
  spendingBasis,
  walletWorth,
  walletScore,
  editCard,
  whatChanged,
  widgets,
  watch,
  lockPick,
  nudgeTargets,
  shoppingTable,
  whoPaysForPurchase,
} from '../ios/engine/entry.ts'
import { whoPaysQuick } from '../ios/engine/who-pays.ts'
import {
  loadApplePoi,
  loadCatalog,
  loadPlaceWords,
  loadWallet,
} from '../src/data/load.ts'
import { EVERYDAY_PURCHASES } from '../src/engine/cheat-sheet.ts'
import { LIFE_EVENTS } from '../src/engine/life-events.ts'
import { addDays } from '../src/engine/periods.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { EXAMPLE_WALLET } from './helpers.ts'
import {
  scan,
  unexplained,
  type Allowed,
  type Finding,
} from './no-minus-helpers.ts'

// What the iPhone app's engine layer hands its screens, for six wallets:
// no raw card, credit or category id, no date format or field name and no
// minus sign in anything a person reads. Its parts are the
// ios-app-text*.test.ts files, so Vitest runs them side by side.

export const TODAY = '2026-12-06'
// The first card pages build the engine's card text, slow on a CI runner.
export const TIMEOUT = 60_000

const catalog: Catalog = await loadCatalog()

// Every id in the card data with a separator in it (a one-word id reads as
// a word, "uber").
const IDS = new Set<string>()
const collect = (v: unknown): void => {
  if (Array.isArray(v)) v.forEach(collect)
  else if (v !== null && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      if (k === 'id' && typeof x === 'string' && /[-_.]/.test(x)) IDS.add(x)
      collect(x)
    }
}
collect(catalog)

// Fields the app acts on and never shows; and fields that hold either an
// id to act on or a line of text, checked only when they're text.
const KEY_FIELD =
  /^(id|ids|code|key|storeKey|kind|choice|cards|renewals|activations|picked|slug|route|field|rule|channel)$|Id$|Ids$/
const ID_OR_TEXT = /^(credit|card|best|a|b|category|merchant|event)$/

// Text the app fills in itself (Abroad.swift), and lines waiting on a fix
// outside the app's code.
export const ALLOWED: Allowed[] = [
  {
    where: /^home( iOS \d+)?\.abroad\./,
    match: /\{(country|time)\}/,
    why: "abroad mode's {country} and {time}, filled in by the app",
  },
  {
    where: /^travel(, .+)?\.trip\.there\.named$/,
    match: /\{country\}/,
    why: "the trip page's {country} while abroad, filled in by the app",
  },
]

// Text that never belongs in front of a person: a date format, a field
// name, a format specifier, or what JavaScript prints for a missing value.
const PLACEHOLDER =
  /MM-DD|YYYY|\bMM\b|<id>|bonus\.opened|\{\w+\}|%@|\bundefined\b|\bNaN\b|\bnull\b|\[object Object\]|\bInfinity\b/
const FIELD_NAME = /(?<![\w/.#=:@-])[a-z]+(?:_[a-z]+)+(?![\w/])/
// A kebab, snake or dotted token not part of a link, address or file name.
const TOKEN = /(?<![\w/.#=:@-])[a-z0-9]+(?:[-_.][a-z0-9]+)+(?![\w/@-])/g
// The app says "bank" to a person.
export const ISSUER = /\bissuers?\b/i

function look(where: string, key: string, text: string, out: Finding[]): void {
  if (KEY_FIELD.test(key)) return
  if (IDS.has(text)) {
    if (!ID_OR_TEXT.test(key)) out.push({ where, text: `raw id: ${text}` })
    return
  }
  if (/^https?:|^[\w-]+:\/\//.test(text)) return
  const placeholder =
    PLACEHOLDER.exec(text) ?? FIELD_NAME.exec(text) ?? ISSUER.exec(text)
  if (placeholder) out.push({ where, text: `"${placeholder[0]}" in: ${text}` })
  for (const m of text.matchAll(TOKEN))
    if (IDS.has(m[0])) out.push({ where, text: `raw id ${m[0]} in: ${text}` })
}

// The updated wallet a change hands back, which the app saves, and the
// ids setup asked about, which the app passes back in.
const DATA_FIELD = /^(wallet|asked)$/

export function sweep(
  where: string,
  value: unknown,
  out: Finding[],
  key = '',
): void {
  if (DATA_FIELD.test(key)) return
  if (typeof value === 'string') look(where, key, value, out)
  else if (Array.isArray(value))
    value.forEach((v, i) => {
      sweep(`${where}[${String(i)}]`, v, out, key)
    })
  else if (value !== null && typeof value === 'object')
    for (const [k, v] of Object.entries(value))
      sweep(`${where}.${k}`, v, out, k)
}

// Away from their brand these cards' rewards count nothing: their rows say
// what they earn and where, never "0%".
const BRAND_ONLY_WALLET = 'cards whose rewards are spent at one brand'
const ZERO = /(?<![\d.])0%/

const zeroes = (where: string, value: unknown, out: Finding[]): void => {
  if (typeof value === 'string') {
    if (ZERO.test(value)) out.push({ where, text: `"0%" in: ${value}` })
  } else if (Array.isArray(value))
    value.forEach((v, i) => {
      zeroes(`${where}[${String(i)}]`, v, out)
    })
  else if (value !== null && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) zeroes(`${where}.${k}`, v, out)
}

type Wallets = Record<
  string,
  { cards: { id: string; enrolled?: string[] }[] } | undefined
>

const example = JSON.parse(
  JSON.stringify(await loadWallet(EXAMPLE_WALLET)),
) as { cards: { id: string }[] }
const rotating = catalog.cards
  .filter((c) => c.caps.some((cap) => cap.rotating))
  .map((c) => ({ id: c.id }))

export const WALLETS: Wallets = {
  empty: undefined,
  'one card': { cards: [{ id: 'amex-gold' }] },
  'a fee card alone': { cards: [{ id: 'amex-platinum' }] },
  'two fee cards that net below zero': {
    cards: [
      { id: 'amex-gold', enrolled: ['uber-cash', 'dining'] },
      { id: 'amex-platinum' },
    ],
  },
  'the nine-card example': example,
  'every rotating card': { cards: rotating },
  [BRAND_ONLY_WALLET]: {
    cards: [
      { id: 'capital-one-rei-co-op-mastercard' },
      { id: 'td-bank-nordstrom-visa' },
      { id: 'capital-one-kohls-rewards-visa' },
    ],
  },
}

const STORES = [
  'Whole Foods',
  'Costco 120',
  'Amazon',
  'Hertz 300',
  'Uber',
  'Delta',
  'Marriott',
  'Shell gas',
  'taxes 5000',
  'Netflix',
  'Paris restaurant',
]

// The wallet with every credit answered, so the score shows a number.
function creditsUsed(
  wallet: Wallets[string],
  credits: 'all' | 'rest' = 'all',
): Wallets[string] {
  let w = wallet
  for (const { id } of wallet?.cards ?? []) {
    const r = editCard({
      wallet: w,
      id,
      edit: { credits },
      today: TODAY,
    })
    if (r.ok) w = r.wallet as Wallets[string]
  }
  return w
}

// Each screen the app draws from the wallet, with what it shows per card.
const OWN_SPENDING = { Groceries: 0, Dining: 400 }

export const novemberHistory = {
  today: '2026-12-14',
  copyOn: true,
  totals: {
    version: 2,
    generation: 0,
    coverageStart: '2026-10-12',
    migrationComplete: true,
    clearedAtMs: null,
    retentionMonth: '2026-12',
    daily: [
      {
        day: '2026-11-15',
        cardId: 'amex-gold',
        count: 38,
        earnedCents: 0,
        unavailable: 38,
      },
    ],
    monthly: [
      ['grocery.supermarket', 20, 65000],
      ['dining', 13, 32500],
      ['gas', 5, 12500],
    ].map(([kind, count, spentCents]) => ({
      month: '2026-11',
      cardId: 'amex-gold',
      kind,
      count,
      spentCents,
      earnedCents: 0,
      bestCents: 0,
      unavailable: count,
      skipped: { unknown: count },
      credits: {},
      subscriptions: [],
    })),
  },
}

// Easy mode with no saved cards answers a batch of the card data at a time.
function easyAll(request: Parameters<typeof easyModeScreen>[0]) {
  let result = easyModeScreen(request)
  while (result.kind === 'partial')
    result = easyModeScreen({ ...request, prior: result.prior })
  return result
}

export function screens(wallet: Wallets[string]): [string, unknown][] {
  const today = TODAY
  const TRIP = {
    country: 'NL',
    from: addDays(today, 1),
    to: addDays(today, 8),
    remind: true,
  }
  const CRUISE = {
    ...TRIP,
    country: 'BS',
    cruise: { line: 'royal-caribbean', from: 'US', ports: ['BS', 'MX'] },
  }
  const held = wallet?.cards.map((c) => c.id) ?? []
  const request = { ...novemberHistory, wallet, spending: { Groceries: 0 } }
  const review = preview(request)
  const applied = applyLogged({
    ...request,
    revision: review.revision,
    selected: review.all.map((r) => r.key),
    policy: 'replace',
  })
  const shown: [string, unknown][] = [
    ['wallet', walletHome({ wallet, today })],
    ['worth', walletWorth({ wallet, today })],
    [
      'worth, the rest of the credits not used',
      walletWorth({ wallet: creditsUsed(wallet, 'rest'), today }),
    ],
    ['score', walletScore({ wallet, today })],
    [
      'score, credits used',
      walletScore({ wallet: creditsUsed(wallet), today }),
    ],
    [
      'score, credits not used',
      walletScore({ wallet: creditsUsed(wallet, 'rest'), today }),
    ],
    [
      'score, own spending',
      walletScore({
        wallet: creditsUsed(wallet),
        today,
        spending: OWN_SPENDING,
      }),
    ],
    ['cards', cards({ wallet, today })],
    ['wallet cards', walletCards({ wallet })],
    ['wallet settings', walletSettings({ wallet })],
    [
      'welcome back',
      restoreOffer({ copy: walletCopy({ wallet, today }).write }),
    ],
    [
      'welcome back, a card on the phone',
      restoreOffer({
        copy: walletCopy({ wallet, today }).write,
        wallet: { version: 1, cards: wallet?.cards.slice(0, 1) ?? [] },
      }),
    ],
    [
      'welcome back, a copy with no cards',
      restoreOffer({
        copy: walletCopy({
          wallet: { version: 1, cards: [], memberships: ['costco'] },
          spending: OWN_SPENDING,
          bills: [{ key: 'phone', monthly: 85 }],
          today,
        }).write,
        wallet,
      }),
    ],
    ['my spending', mySpending({})],
    [
      'logged spending review',
      [
        review.privacy,
        preview({ ...request, copyOn: false }).privacy,
        review.copy,
        review.all,
        applied.choices.map((c) => c.label),
      ],
    ],
    [
      'logged spending details',
      spendingBasis({
        ...request,
        spending: applied.overrides,
        evidence: applied.evidence,
      }),
    ],
    ['my spending, changed', mySpending({ spending: OWN_SPENDING })],
    [
      'worth, own spending',
      walletWorth({ wallet, today, spending: OWN_SPENDING }),
    ],
    ['past cards', pastCards({ wallet, today })],
    ['what changed', whatChanged({ wallet, today })],
    ['best setups', bestSetups({ wallet, today })],
    [
      'best setups, own spending',
      bestSetups({ wallet, today, spending: OWN_SPENDING }),
    ],
    ['travel', travel({ wallet, today })],
    // A trip saved on the phone, there now with the phone elsewhere, and
    // one in the U.S. leaving tomorrow.
    [
      'travel, there on a trip',
      travel({
        wallet,
        today,
        trip: { ...TRIP, from: today },
        here: 'GB',
      }),
    ],
    [
      'travel, a U.S. trip',
      travel({ wallet, today, trip: { ...TRIP, country: 'US' } }),
    ],
    ['travel, a cruise', travel({ wallet, today, trip: CRUISE })],
    [
      'travel, an Alaska cruise under way',
      travel({
        wallet,
        today,
        trip: {
          ...CRUISE,
          from: today,
          cruise: { line: null, from: 'US', ports: ['US', 'CA', 'PR'] },
        },
      }),
    ],
    ['reminders, a cruise', reminders({ wallet, today, trip: CRUISE })],
    ['wallet, a trip', walletHome({ wallet, today, trip: TRIP })],
    ['reminders, a trip', reminders({ wallet, today, trip: TRIP })],
    [
      'reminders, a U.S. trip',
      reminders({ wallet, today, trip: { ...TRIP, country: 'US' } }),
    ],
    ['phone protection', protection({ id: 'phone', wallet, today })],
    ['rental protection', protection({ id: 'rental', wallet, today })],
    ['bills', bills({ wallet, today })],
    ['card index', cardIndex({ wallet, today })],
    ['bonus rules', bonusRulesScreen({ wallet, today })],
    ['widgets', widgets({ wallet, today })],
    ['bonus widget', bonusWidget({ wallet, today })],
    [
      'watch',
      watch({
        wallet,
        today,
        now: Date.parse(`${today}T18:00:00Z`),
        store: {
          query: 'Lululemon',
          seen: Date.parse(`${today}T18:00:00Z`),
        },
      }),
    ],
    ['watch abroad', watch({ wallet, today, abroad: true })],
    ...['Whole Foods Market', 'Dunkin', 'Lululemon', 'Shell'].map(
      (query): [string, unknown] => [
        `lock pick, ${query}`,
        lockPick({ query, wallet, today }),
      ],
    ),
    [
      'shopping table',
      shoppingTable({
        wallet,
        today,
        targets: nudgeTargets({ wallet, today }),
        places: ['Whole Foods Market', 'Dunkin', 'Lululemon', 'Lyft'].map(
          (query, i) => ({ id: `place-${String(i)}`, query }),
        ),
      }),
    ],
    ['reminders', reminders({ wallet, today })],
    [
      'reminders, picker adds',
      reminders({
        wallet,
        today,
        adds: held.map((cardId) => ({ cardId, added: addDays(today, -1) })),
      }),
    ],
    ...held.flatMap((id): [string, unknown][] => [
      [`day one ${id}`, dayOneScreen({ wallet, id, today })],
      [
        `day one offer ${id}`,
        dayOneOffer({ wallet, id, today, opened: today }),
      ],
    ]),
    [
      'wallet pass',
      { ...walletPass({ wallet, today }), url: null, fields: null },
    ],
    ['compare picker', comparePicker({ id: held[0] ?? null, wallet })],
    [
      'nearby',
      nearby({
        places: [
          {
            name: 'Whole Foods Market',
            category: 'MKPOICategoryStore',
            meters: 40,
          },
          {
            name: 'Blue Bottle Coffee',
            category: 'MKPOICategoryCafe',
            meters: 60,
          },
          { name: 'Hertz', category: 'MKPOICategoryCarRental', meters: 90 },
          { name: 'Unknown Place', category: null, meters: 120 },
        ],
        wallet,
        today,
      }),
    ],
  ]
  for (const business of [false, true]) {
    const filters = { kind: 'any' as const, noAnnualFee: false, business }
    shown.push([
      `next card ${String(business)}`,
      nextCard({ wallet, filters, today }),
    ])
    shown.push([
      `big purchase ${String(business)}`,
      bigPurchase({ wallet, business, today }),
    ])
  }
  for (const event of LIFE_EVENTS.filter((e) => !e.taxes))
    shown.push([
      `big purchase ${event.slug}`,
      bigPurchase({ wallet, event: event.slug, amount: 10_000, today }),
    ])
  for (const query of STORES) {
    shown.push([`answer ${query}`, answer({ query, wallet, all: true, today })])
    shown.push([`brief ${query}`, brief({ query, wallet, today })])
    shown.push([`arrival ${query}`, arrival({ query, wallet, today })])
  }
  shown.push([
    'abroad answer',
    answer({ query: 'Restaurants', wallet, abroad: true, today }),
  ])
  for (const [where, spending] of [
    ['easy mode', undefined],
    ['easy mode, own spending', OWN_SPENDING],
  ] as const) {
    const easy = easyAll({ wallet, today, spending })
    shown.push([where, easy])
    shown.push([`${where}, wallet row`, easyWallet({ wallet })])
    if (easy.kind === 'held') {
      shown.push([
        `${where}, wallet with rules on`,
        easyWallet({ wallet, accepted: easy.mapping }),
      ])
      shown.push([
        `${where}, widget`,
        easyWidget({
          accepted: easy.mapping,
          labels: EVERYDAY_PURCHASES.map((p) => p.label),
          until: today,
        }),
      ])
      shown.push([
        `${where}, saved rules`,
        easyModeScreen({ wallet, today, spending, accepted: easy.mapping }),
      ])
      shown.push([
        `${where}, saved rules gone`,
        easyModeScreen({
          wallet,
          today,
          spending,
          accepted: { defaultId: 'a-card-no-longer-offered' },
        }),
      ])
    }
  }
  shown.push(['Who pays quick purchases', whoPaysQuick()])
  for (const query of ['Dining 80', 'Groceries 80', 'Costco', 'Hotels 200']) {
    const { view, every } = whoPaysForPurchase({
      query,
      today,
      wallet: wallet === undefined ? null : WalletSchema.parse(wallet),
      otherCards: ['wells-fargo-active-cash'],
    })
    shown.push([`Who pays ${query}`, { view, every }])
  }
  for (const cat of catalog.categories)
    shown.push([`answer ${cat.id}`, answer({ query: cat.name, wallet, today })])
  for (const id of held) {
    shown.push([`card page ${id}`, cardPage({ id, wallet, today })])
    shown.push([`card settings ${id}`, cardSettings({ id, wallet, today })])
    shown.push([`removal ${id}`, removal({ id })])
    shown.push([`setup ${id}`, setup({ wallet, ids: [id], today })])
    shown.push([
      `log ${id}`,
      logPurchase({
        wallet,
        cardId: id,
        merchant: 'Whole Foods',
        amount: 54,
        today,
      }),
    ])
    if ((catalog.cards.find((c) => c.id === id)?.annual_fee ?? 0) > 0) {
      const worth = cardFeeCheck({ id, wallet, today })
      shown.push([`fee check ${id}`, worth])
      if (worth.basis !== null)
        for (const { id: level } of worth.basis.levels)
          for (const against of ['baseline', 'cards'] as const)
            shown.push([
              `fee check ${id} ${level} ${against}`,
              feeCheckView({ basis: worth.basis, level, picked: [], against }),
            ])
      const own = cardFeeCheck({ id, wallet, today, spending: OWN_SPENDING })
      shown.push([`fee check ${id}, own spending`, own])
      if (own.basis !== null)
        for (const { id: level } of own.basis.levels)
          for (const against of ['baseline', 'cards'] as const)
            shown.push([
              `fee check ${id}, own spending, ${level} ${against}`,
              feeCheckView({ basis: own.basis, level, picked: [], against }),
            ])
    }
    for (const other of held.filter((o) => o !== id).slice(0, 3))
      shown.push([
        `compare ${id} ${other}`,
        compareCards({ a: id, b: other, wallet, today }),
      ])
  }
  return shown
}

export async function useData(): Promise<void> {
  useCatalog(catalog)
  useApplePoi(await loadApplePoi(undefined, catalog))
  usePlaceWords(await loadPlaceWords(undefined, catalog))
}

const groups: { first: string; last: string; ids: string[] }[] = []
for (let i = 0; i < catalog.cards.length; i += 40) {
  const ids = catalog.cards.slice(i, i + 40).map((c) => c.id)
  groups.push({ first: ids[0] ?? '', last: ids.at(-1) ?? '', ids })
}

export const seen: Finding[] = []
export const kinds = (found: Finding[]) => {
  seen.push(...found)
  return unexplained(found, ALLOWED)
}

// Every other group of card pages, from the first or the second.
export const cardGroups = (half: 0 | 1) =>
  groups.filter((_, i) => i % 2 === half)

// The wallets each ios-app-text file sweeps; the last part also takes any
// wallet none of them names.
const WALLET_PARTS = [
  ['empty', 'the nine-card example'],
  ['one card', 'a fee card alone'],
  ['two fee cards that net below zero', 'every rotating card'],
]

export function walletsOf(part: 0 | 1 | 2): string[] {
  const named = WALLET_PARTS.flat()
  return Object.keys(WALLETS).filter(
    (name) =>
      WALLET_PARTS[part]?.includes(name) ||
      (part === WALLET_PARTS.length - 1 && !named.includes(name)),
  )
}

export function cardPagesClean(group: string[]): void {
  const ids: Finding[] = []
  const minus: Finding[] = []
  for (const id of group) {
    const page = cardPage({ id, today: TODAY })
    sweep(`card page ${id}`, page, ids)
    scan(`card page ${id}`, page, minus)
  }
  expect(kinds(ids)).toEqual([])
  expect(kinds(minus)).toEqual([])
}

export function walletScreensClean(name: string): void {
  const ids: Finding[] = []
  const minus: Finding[] = []
  const zero: Finding[] = []
  for (const [where, value] of screens(WALLETS[name])) {
    sweep(where, value, ids)
    scan(where, value, minus)
    if (name === BRAND_ONLY_WALLET) zeroes(where, value, zero)
  }
  expect(kinds(ids)).toEqual([])
  expect(kinds(minus)).toEqual([])
  expect(kinds(zero)).toEqual([])
}
