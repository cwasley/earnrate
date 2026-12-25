import { test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { EPSILON } from '../src/engine/compare.ts'
import { singleMcc } from '../src/engine/evaluate.ts'
import {
  addDays,
  choicePeriod,
  inEffect,
  periodKey,
} from '../src/engine/periods.ts'
import { recommend } from '../src/engine/recommend.ts'
import { siteBookings } from '../src/engine/travel-sites.ts'
import { currencyValuation } from '../src/engine/valuation.ts'
import type { MerchantResolution, Purchase } from '../src/engine/types.ts'
import { whoPays, type WhoPaysBill } from '../src/engine/who-pays.ts'
import {
  findMerchant,
  resolveMerchantById,
  resolvePlace,
} from '../src/merchants/resolve.ts'
import { PaymentMethod, type Card } from '../src/schema/card.ts'
import type { Wallet, WalletCard } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
const cards = new Map(catalog.cards.map((c) => [c.id, c]))
const merchants = [...catalog.merchants.overrides, ...catalog.merchants.seed]
const pumpOrders = [
  'Wawa at the pump',
  'Sheetz PAY-AT-THE-PUMP',
  'Circle K pump #4',
  'Quick Trip at the fuel pump #12',
  'Holiday Gas pump #4',
  'QuikTrip at gas pumps',
]
const places = [
  merchants.map((m) => m.name),
  merchants.filter((m) => m.ambiguity).map((m) => m.name),
  merchants.filter((m) => m.online || m.in_store).map((m) => m.name),
  merchants.filter((m) => m.kind || m.booked_via.length).map((m) => m.name),
  merchants
    .filter((m) => catalog.perks?.brand_only?.some((b) => b.at.includes(m.id)))
    .map((m) => m.name),
  [
    'Costco Gas',
    'Walmart Gas',
    'Wawa',
    'Sheetz',
    'Circle K',
    ...pumpOrders,
    'Wawa at the pump in app',
    'Wawa, Short Pump',
    'Sheetz at Pump Road',
    'Wawa not at the pump',
    'Wawa at the pump / app',
    'Sheetz in store',
    'Sam’s Club Gas',
    'BJ’s Gas',
    'Costco',
    'Costco in store',
    'Petco',
    'costco.com',
  ],
  [
    'phone',
    'phone abroad',
    'Dining',
    'groceries',
    'gas',
    'Verizon',
    'Best Buy',
    'taxes',
  ],
  [
    'flights',
    'hotels',
    'Delta through Chase Travel',
    'Hilton',
    'Amex Travel',
    'Airbnb',
  ],
]
const seed = Number(process.env.WHO_PAYS_SEED ?? 350165)
const target = Number(process.env.WHO_PAYS_DEFINITE ?? 100)

function randomSource(start: number) {
  let state = start
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}
type Random = ReturnType<typeof randomSource>
function pick<T>(random: Random, values: readonly T[]): T {
  const value = values[Math.floor(random() * values.length)]
  if (value === undefined) throw new Error('Empty sample')
  return value
}
function sample<T>(random: Random, values: T[], count: number) {
  if (count > values.length) throw new Error('Not enough values')
  const chosen = new Set<T>()
  while (chosen.size < count) chosen.add(pick(random, values))
  return [...chosen]
}

function complete(
  random: Random,
  date: string,
  held: WalletCard,
  card: Card,
  resolving: boolean,
) {
  const result = { ...held }
  result.opened ??=
    held.bonus?.opened ?? addDays(date, -pick(random, [0, 45, 180, 400, 730]))
  result.anniversary ??= result.opened.slice(5)
  result.activated = [...held.activated]
  for (const rule of card.rules) {
    if (
      rule.requires?.activation &&
      inEffect(rule, date) &&
      !result.activated.includes(rule.id) &&
      random() < 0.5
    )
      result.activated.push(rule.id)
  }
  const period = periodKey(choicePeriod(card) ?? 'calendar_year', date, null)
  if (period && card.choices.length) {
    const picks = { ...held.chosen?.picks }
    for (const choice of card.choices) {
      const known = picks[choice.id] ?? []
      const available = Object.keys(choice.options).filter(
        (k) => !known.includes(k),
      )
      picks[choice.id] = [
        ...known,
        ...sample(random, available, choice.pick - known.length),
      ]
    }
    result.chosen = { period, picks }
  }
  result.cap_usage = { ...held.cap_usage }
  for (const cap of capsOf(card)) {
    const key = periodKey(cap.period, date, result.anniversary)
    if (key && !result.cap_usage[cap.id])
      result.cap_usage[cap.id] = {
        period: key,
        spent: resolving
          ? 0
          : pick(random, [0, cap.amount, Math.floor(random() * cap.amount)]),
      }
  }
  return result
}

function capsOf(card: Card) {
  return [
    ...card.caps,
    ...card.rules.flatMap((r) =>
      typeof r.cap === 'object' ? [{ ...r.cap, id: r.id }] : [],
    ),
  ]
}

// With no amount, an answer takes the purchase to fit under any cap whose
// spending isn't tracked.
function untrackedRoom(wallets: Wallet[]) {
  let room = Infinity
  for (const held of wallets.flatMap((w) => w.cards)) {
    const card = cards.get(held.id)
    for (const cap of card ? capsOf(card) : [])
      if (held.cap_usage[cap.id]?.spent === 0) room = Math.min(room, cap.amount)
  }
  return room
}

function drawWallet(
  random: Random,
  date: string,
  ids: string[],
  known?: Wallet,
): Wallet {
  const valuations = { ...known?.valuations }
  const held = ids.map((id) => {
    const card = cards.get(id)
    if (!card) throw new Error(id)
    const base = known?.cards.find((c) => c.id === id) ?? {
      id,
      activated: [],
      cap_usage: {},
    }
    const result = complete(random, date, base, card, !!known)
    for (const currency of [card.currency, card.pools_into?.currency]) {
      if (!currency) continue
      const saved = valuations[currency]
      if (known && saved !== undefined) {
        valuations[currency] = currencyValuation(
          catalog,
          { valuations },
          currency,
        ).centsPerUnit
        continue
      }
      if (
        typeof saved === 'number' ||
        (saved?.value !== undefined && !saved.range) ||
        (!known && (saved || random() < 0.5))
      )
        continue
      const range =
        saved?.range ?? catalog.currencies.find((c) => c.id === currency)?.range
      if (range && !known) {
        const [lo, hi] = range
        const value = pick(random, [lo, hi, lo + (hi - lo) * random()])
        valuations[currency] = pick<Wallet['valuations'][string]>(random, [
          value,
          { value },
          {},
          { range },
          { value, range },
        ])
      }
    }
    if (known) {
      delete result.bonus
      return result
    }
    if (card.welcome_offer && result.opened && random() < 0.3)
      result.bonus = {
        opened: result.opened,
        spent: Math.floor(3000 * random()),
      }
    if (random() < 0.5) delete result.opened
    if (random() < 0.5) delete result.chosen
    if (random() < 0.5) result.cap_usage = {}
    return result
  })
  return {
    cards: held,
    valuations,
    memberships:
      known?.memberships ??
      sample(random, catalog.memberships, Math.floor(random() * 3)).map(
        (m) => m.id,
      ),
  }
}

function drawBill(random: Random): WhoPaysBill {
  const merchant = pick(random, pick(random, places))
  const at = resolvePlace(catalog, merchant, null)
  const channel =
    at.channel || at.channelWords
      ? null
      : pick(random, [null, null, 'in_store', 'online'] as const)
  const purchase: Purchase = {
    merchant,
    channel,
    payment: random() < 0.5 ? null : pick(random, PaymentMethod.options),
    date: pick(random, [
      '2026-02-12',
      '2026-05-24',
      '2026-08-31',
      '2026-12-08',
    ]),
    country: pick(random, ['US', 'US', 'US', 'ZZ', 'CA']),
    amount: random() < 0.4 ? null : Math.ceil(random() * 600000) / 100,
  }
  return {
    purchase,
    merchant: resolvePlace(catalog, merchant, channel),
    travelSites: random() < 0.5,
  }
}

function resolveBill(random: Random, bill: WhoPaysBill) {
  const { purchase: p, merchant: at } = bill
  const country =
    p.country === 'ZZ' || (p.country === 'US' && at.place?.abroad)
      ? pick(random, ['FR', 'CA', 'MX'])
      : p.country
  const store = at.merchantId ? findMerchant(catalog, at.merchantId) : null
  const pump =
    at.category.split('.')[0] === 'gas' &&
    (pumpOrders.includes(p.merchant) ||
      !store?.ambiguity?.may_code_as.includes('convenience_store')) &&
    !store?.online &&
    at.channel !== 'online' &&
    p.payment !== 'paypal'
  const payment =
    p.payment ??
    pick(
      random,
      pump ||
        p.channel === 'in_store' ||
        (at.channelWords && at.channel === 'in_store')
        ? PaymentMethod.options.filter((m) => m !== 'paypal')
        : PaymentMethod.options,
    )
  const fixed = pump
    ? 'in_store'
    : at.channel === 'in_store' && store && store.online && !at.channelWords
      ? null
      : at.channel
  const channel =
    p.channel ??
    fixed ??
    (payment === 'paypal'
      ? 'online'
      : pick(random, ['online', 'in_store'] as const))
  const amount =
    p.amount ??
    pick(random, [1, 80, 500, 5000, 50000, Math.ceil(random() * 1e6) / 100])
  const purchase = { ...p, country, payment, amount, channel }
  let merchant = resolvePlace(catalog, p.merchant, channel)
  const paths =
    (store && store.kind === 'portal') || bill.travelSites
      ? at.bookedVia.slice()
      : []
  if (
    bill.travelSites &&
    country === 'US' &&
    !at.bookedThrough &&
    !store?.kind &&
    (at.source === 'category' || (store && at.category !== 'travel'))
  )
    paths.push(...siteBookings(catalog, at.category).map((b) => b.merchant.id))
  if (at.bookedThrough?.brand) {
    const airline = merchants.find(
      (m) =>
        m.name === at.bookedThrough?.brand &&
        m.category === 'travel.flights' &&
        !m.kind,
    )
    if (airline) paths.push(airline.id)
  }
  if (paths.length && random() < 0.6)
    merchant =
      resolveMerchantById(catalog, pick(random, paths), channel) ?? merchant
  if (merchant.ambiguity && random() < 0.5) {
    const category = pick(random, merchant.ambiguity.mayCodeAs)
    merchant = {
      ...merchant,
      category,
      likelyMcc: singleMcc(catalog, category),
      ambiguity: null,
    }
  }
  return { merchant, purchase }
}

type Trial = { bill: WhoPaysBill; local: Wallet; other: string[] }
type Resolution = {
  purchase: Purchase
  merchant: MerchantResolution
  local: Wallet
  other: Wallet
}

function oracle(trial: Trial, resolved: Resolution) {
  function select(side: 'local' | 'other') {
    const ids =
      side === 'local' ? trial.local.cards.map((c) => c.id) : trial.other
    const wallet = resolved[side]
    const result = recommend(
      catalog,
      { ...wallet, cards: wallet.cards.filter((c) => ids.includes(c.id)) },
      resolved.purchase,
      resolved.merchant,
      {
        credits: false,
        travelSites: false,
        today: resolved.purchase.date,
        zeroPick: true,
      },
    )
    return {
      pick: result.ranked.find((r) => r.cardId === result.decision?.cardId),
      refused: !result.ranked.length && result.excluded.length > 0,
    }
  }
  const { pick: a, refused: noLocal } = select('local')
  const { pick: b, refused: noOther } = select('other')
  if (a && !b && noOther) return 'local'
  if (b && !a && noLocal) return 'other'
  if (!a || !b) return 'undecided'
  const rate = a.effectiveReturnPct - b.effectiveReturnPct
  if (
    Math.abs(rate) <= EPSILON ||
    (trial.bill.purchase.amount !== null && a.earned === b.earned)
  )
    return 'either'
  return rate > 0 ? 'local' : 'other'
}

const verdict = ({ bill, local, other }: Trial) =>
  whoPays(catalog, bill, local, other, bill.purchase.date)

function shrink(trial: Trial, resolved: Resolution) {
  let reduced = trial
  for (const side of ['local', 'other'] as const) {
    for (const id of side === 'local'
      ? trial.local.cards.map((c) => c.id)
      : trial.other) {
      const next =
        side === 'local'
          ? {
              ...reduced,
              local: {
                ...reduced.local,
                cards: reduced.local.cards.filter((c) => c.id !== id),
              },
            }
          : { ...reduced, other: reduced.other.filter((c) => c !== id) }
      const result = verdict(next).outcome
      if (result !== 'undecided' && result !== oracle(next, resolved))
        reduced = next
    }
  }
  const includes = (id: string) => reduced.local.cards.some((c) => c.id === id)
  return {
    trial: reduced,
    resolved: {
      ...resolved,
      local: {
        ...resolved.local,
        cards: resolved.local.cards.filter((c) => includes(c.id)),
      },
      other: {
        ...resolved.other,
        cards: resolved.other.cards.filter((c) => reduced.other.includes(c.id)),
      },
    },
    before: verdict(reduced).outcome,
    after: oracle(reduced, resolved),
  }
}

test(
  'Who pays survives complete resolutions of the same purchase for both owners',
  () => {
    const random = randomSource(seed)
    let definite = 0
    let withheld = 0
    let stable = 0
    const draws = 12
    while (definite < target) {
      const bill = drawBill(random)
      const { date } = bill.purchase
      const ids = () =>
        sample(random, catalog.cards, 2 + Math.floor(random() * 4)).map(
          (c) => c.id,
        )
      const localIds = ids()
      const local = drawWallet(random, date, localIds)
      const other = ids()
      const trial = { bill, local, other }
      const result = verdict(trial)
      if (definite + withheld > 50 * target)
        throw new Error('Too few definite verdicts')
      if (result.rows.some((r) => r.status !== 'ranked'))
        throw new Error(JSON.stringify({ seed, trial }))
      const outcomes = new Set<string>()
      for (let i = 0; i < draws; i++) {
        const drawn = {
          ...resolveBill(random, bill),
          local: drawWallet(random, date, localIds, local),
          other: drawWallet(random, date, other, {
            cards: [],
            memberships: [],
            valuations: {},
          }),
        }
        const resolved =
          bill.purchase.amount === null
            ? {
                ...drawn,
                purchase: {
                  ...drawn.purchase,
                  amount: Math.min(
                    drawn.purchase.amount,
                    untrackedRoom([drawn.local, drawn.other]),
                  ),
                },
              }
            : drawn
        const outcome = oracle(trial, resolved)
        if (result.outcome !== 'undecided' && outcome !== result.outcome)
          throw new Error(
            JSON.stringify({
              seed,
              definite,
              withheld,
              ...shrink(trial, resolved),
            }),
          )
        outcomes.add(outcome)
        if (outcomes.size > 1 || outcome === 'undecided') break
      }
      if (result.outcome !== 'undecided') definite++
      else {
        withheld++
        if (outcomes.size === 1 && !outcomes.has('undecided')) stable++
      }
    }
    console.log({
      seed,
      definite,
      draws,
      withheld,
      stable,
      overWithholding: stable / withheld,
    })
  },
  process.env.WHO_PAYS_DEFINITE ? 3600000 : 15000,
)
