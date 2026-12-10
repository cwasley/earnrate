import { readdir, readFile } from 'node:fs/promises'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  about,
  answer,
  applePayText,
  arrival,
  bestSetups,
  bigPurchase,
  bills,
  bonusRulesScreen,
  bonusWidget,
  brief,
  cardFeeWorth,
  feeWorthView,
  cardIndex,
  cardPage,
  cards,
  cardSettings,
  compareCards,
  comparePicker,
  home,
  logPurchase,
  nearby,
  nextCard,
  pastCards,
  protection,
  reminders,
  removal,
  setup,
  suggest,
  travel,
  useApplePoi,
  useCatalog,
  usePlaceWords,
  walletCards,
  walletHome,
  walletPass,
  walletSettings,
  mySpending,
  walletWorth,
  walletScore,
  editCard,
  whatChanged,
  widgets,
} from '../ios/engine/entry.ts'
import {
  loadApplePoi,
  loadCatalog,
  loadPlaceWords,
  loadWallet,
} from '../src/data/load.ts'
import { LIFE_EVENTS } from '../src/engine/life-events.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { EXAMPLE_WALLET } from './helpers.ts'
import {
  scan,
  unexplained,
  unused,
  type Allowed,
  type Finding,
} from './no-minus-helpers.ts'

// What the iPhone app's engine layer hands its screens, for six wallets:
// no raw card, credit or category id, no date format or field name and no
// minus sign in anything a person reads.

const TODAY = '2026-12-06'
// The first card pages build the engine's card text, slow on a CI runner.
const TIMEOUT = 60_000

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
  /^(id|ids|key|storeKey|kind|choice|cards|renewals|activations|picked|slug|route|field|rule)$|Id$|Ids$/
const ID_OR_TEXT = /^(credit|card|best|a|b|category|merchant|event)$/

// Text the app fills in itself (Abroad.swift), and lines waiting on a fix
// outside the app's code.
const ALLOWED: Allowed[] = [
  {
    where: /^home( iOS \d+)?\.abroad\./,
    match: /\{(country|time)\}/,
    why: "abroad mode's {country} and {time}, filled in by the app",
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
const ISSUER = /\bissuers?\b/i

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

// The updated wallet a change hands back, which the app saves.
const DATA_FIELD = /^wallet$/

function sweep(where: string, value: unknown, out: Finding[], key = ''): void {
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

const WALLETS: Wallets = {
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

function screens(wallet: Wallets[string]): [string, unknown][] {
  const today = TODAY
  const held = wallet?.cards.map((c) => c.id) ?? []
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
    ['my spending', mySpending({})],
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
    ['phone protection', protection({ id: 'phone', wallet, today })],
    ['rental protection', protection({ id: 'rental', wallet, today })],
    ['bills', bills({ wallet, today })],
    ['card index', cardIndex({ wallet, today })],
    ['bonus rules', bonusRulesScreen({ wallet, today })],
    ['widgets', widgets({ wallet, today })],
    ['bonus widget', bonusWidget({ wallet, today })],
    ['reminders', reminders({ wallet, today })],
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
      const worth = cardFeeWorth({ id, wallet, today })
      shown.push([`fee worth ${id}`, worth])
      if (worth.basis !== null)
        for (const level of ['less', 'typical', 'more'] as const)
          for (const against of ['no-fee', 'others'] as const)
            shown.push([
              `fee worth ${id} ${level} ${against}`,
              feeWorthView({ basis: worth.basis, level, picked: [], against }),
            ])
      const own = cardFeeWorth({ id, wallet, today, spending: OWN_SPENDING })
      shown.push([`fee worth ${id}, own spending`, own])
      if (own.basis !== null)
        for (const level of ['less', 'typical', 'more'] as const)
          for (const against of ['no-fee', 'others'] as const)
            shown.push([
              `fee worth ${id}, own spending, ${level} ${against}`,
              feeWorthView({ basis: own.basis, level, picked: [], against }),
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

beforeAll(async () => {
  useCatalog(catalog)
  useApplePoi(await loadApplePoi(undefined, catalog))
  usePlaceWords(await loadPlaceWords(undefined, catalog))
})

const groups: { first: string; last: string; ids: string[] }[] = []
for (let i = 0; i < catalog.cards.length; i += 40) {
  const ids = catalog.cards.slice(i, i + 40).map((c) => c.id)
  groups.push({ first: ids[0] ?? '', last: ids.at(-1) ?? '', ids })
}

const seen: Finding[] = []
const kinds = (found: Finding[]) => {
  seen.push(...found)
  return unexplained(found, ALLOWED)
}

describe("the iPhone app's text shows no raw id, placeholder or minus sign", () => {
  test('screens that need no wallet', () => {
    const ids: Finding[] = []
    const minus: Finding[] = []
    const shown: [string, unknown][] = [
      ['home', home({ ios: 26 })],
      ['home iOS 18', home({ ios: 18 })],
      ['apple pay', applePayText(26)],
      [
        'about',
        about({
          appVersion: '1.4 (49)',
          downloaded: true,
          refused: '2027.01.01',
        }),
      ],
      ...['amex', 'sapphire', 'whole', 'gas', 'xyz'].map(
        (query): [string, unknown] => [`suggest ${query}`, suggest({ query })],
      ),
    ]
    for (const [where, value] of shown) {
      sweep(where, value, ids)
      scan(where, value, minus)
    }
    expect(kinds(ids)).toEqual([])
    expect(kinds(minus)).toEqual([])
  })

  // In groups, so each test stays well inside the timeout on a CI runner.
  test.for(groups)(
    'the card pages from $first to $last',
    { timeout: TIMEOUT },
    ({ ids: group }) => {
      const ids: Finding[] = []
      const minus: Finding[] = []
      for (const id of group) {
        const page = cardPage({ id, today: TODAY })
        sweep(`card page ${id}`, page, ids)
        scan(`card page ${id}`, page, minus)
      }
      expect(kinds(ids)).toEqual([])
      expect(kinds(minus)).toEqual([])
    },
  )

  test.for(Object.keys(WALLETS))('with %s', { timeout: TIMEOUT }, (name) => {
    const ids: Finding[] = []
    const minus: Finding[] = []
    for (const [where, value] of screens(WALLETS[name])) {
      sweep(where, value, ids)
      scan(where, value, minus)
    }
    expect(kinds(ids)).toEqual([])
    expect(kinds(minus)).toEqual([])
  })

  test('every allowance still matches something', () => {
    expect(unused(seen, ALLOWED)).toEqual([])
  })

  test('the sweep finds what it looks for', () => {
    const found: Finding[] = []
    sweep(
      't',
      { title: 'amex-gold', id: 'amex-gold', cardId: 'amex-gold' },
      found,
    )
    sweep('t', { text: 'Earns 4x at travel.car_rental' }, found)
    sweep('t', { text: 'Add the MM-DD date' }, found)
    sweep('t', { text: 'Resets each cardmember_year' }, found)
    sweep('t', { text: 'Worth undefined a year' }, found)
    sweep('t', { lead: 'What issuers changed' }, found)
    sweep(
      't',
      {
        url: 'https://www.earnrate.dev/cards/amex-gold',
        text: 'See earnrate.dev/cards/amex-gold or 2026-12-06',
      },
      found,
    )
    expect(found.map((f) => f.text)).toEqual([
      'raw id: amex-gold',
      'raw id travel.car_rental in: Earns 4x at travel.car_rental',
      '"MM-DD" in: Add the MM-DD date',
      '"cardmember_year" in: Resets each cardmember_year',
      '"undefined" in: Worth undefined a year',
      '"issuers" in: What issuers changed',
    ])
  })
})

// Swift string literals, interpolations taken out, on lines that aren't
// comments: `card.issuer` and `"skippedIssuers"` aren't words a person reads.
function swiftIssuerLines(source: string): string[] {
  return source
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .flatMap((line) =>
      [...line.matchAll(/"((?:[^"\\]|\\.)*)"/g)]
        .map((m) => (m[1] ?? '').replace(/\\\([^)]*\)/g, ''))
        .filter((text) => ISSUER.test(text)),
    )
}

test('no Swift string in the app says issuer to a person', async () => {
  const root = new URL('../ios/earnrate/', import.meta.url)
  const files = (await readdir(root, { recursive: true })).filter((f) =>
    f.endsWith('.swift'),
  )
  expect(files.length).toBeGreaterThan(10)
  const found: string[] = []
  for (const file of files)
    for (const text of swiftIssuerLines(
      await readFile(new URL(file, root), 'utf8'),
    ))
      found.push(`${file}: ${text}`)
  expect(found).toEqual([])
  expect(
    swiftIssuerLines(
      'Text("Pick an issuer")\n// the issuer\nDisplayRepresentation(subtitle: "\\(issuer)")',
    ),
  ).toEqual(['Pick an issuer'])
})
