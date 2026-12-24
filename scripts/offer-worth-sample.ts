// Made-up wallets run through Next card's groups (worthOffers) at every
// spending range, then checked against what each card shown really comes to
// on a month's spending picked at random inside the range. Used by
// scripts/offer-worth-audit.ts and tests/offer-worth-sample.test.ts.
import { idealHolding } from '../src/engine/explore.ts'
import {
  worthOffers,
  worthRuns,
  type WorthOffer,
} from '../src/engine/offer-worth.ts'
import { compareOffers, type OfferSummary } from '../src/engine/offers.ts'
import { addMonthsTo } from '../src/engine/repeat-bonus.ts'
import {
  resolveSpendLines,
  spendLineFor,
  TYPICAL_MONTHLY_SPEND,
  type ResolvedLine,
} from '../src/engine/simulate.ts'
import {
  SPENDING_RANGES,
  spendingAmounts,
  type SpendingRange,
} from '../src/engine/spending-range.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'

const FILTERS = {
  kind: 'any',
  business: false,
  noAnnualFee: false,
  includeHeld: false,
} as const

// Cards many people hold, picked seven times in ten.
const POPULAR = [
  'chase-freedom-unlimited',
  'chase-freedom-flex',
  'chase-sapphire-preferred',
  'chase-sapphire-reserve',
  'amex-gold',
  'amex-platinum',
  'amex-blue-cash-preferred',
  'amex-blue-cash-everyday',
  'capital-one-quicksilver',
  'capital-one-savor',
  'capital-one-venture',
  'capital-one-venture-x',
  'citi-double-cash',
  'citi-custom-cash',
  'discover-it-cash-back',
  'wells-fargo-active-cash',
  'wells-fargo-autograph',
  'apple-card',
  'chase-prime-visa',
  'citi-costco-anywhere-visa',
  'bank-of-america-unlimited-cash-rewards',
]
const MOST_CARDS = 5
const MOST_PAST = 3
// Someone over the last range's low amount can spend more than its top.
const OVER_TOP = 8000

export type Mix = 'typical' | 'random'

export type SampleRow = {
  wallet: string[]
  past: string[] // cards closed, with the month their bonus posted
  range: SpendingRange['id']
  mix: Mix
  monthly: number
  cardId: string
  group: 'keep' | 'bonus' | 'unlikely'
  first: boolean // leads its group, which `unlikely` never does
  shown: number // two years, as listed
  real: number
  realYearTwo: number
}

export type Sample = {
  rows: SampleRow[]
  lists: number
  noneKept: number // lists with nothing worth keeping
}

// A linear congruential generator, so a seed always gives the same wallets.
export function randomFrom(seed: number): () => number {
  let state = seed
  const next = () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
  for (let i = 0; i < 20; i++) next()
  return next
}

function randomCards(
  catalog: Catalog,
  random: () => number,
  most: number,
): string[] {
  const known = new Set(catalog.cards.map((c) => c.id))
  const popular = POPULAR.filter((id) => known.has(id))
  const every = catalog.cards
    .filter(
      (c) =>
        !c.business &&
        c.network !== 'store' &&
        c.requires_membership === undefined,
    )
    .map((c) => c.id)
  const count = Math.floor(random() * (most + 1))
  const ids = new Set<string>()
  while (ids.size < count) {
    const from = random() < 0.7 ? popular : every
    ids.add(from[Math.floor(random() * from.length)] ?? 'amex-gold')
  }
  return [...ids]
}

// The typical month's kinds of spending, one in five at zero and the rest
// spread log-normally.
function randomMix(random: () => number) {
  const normal = () =>
    Math.sqrt(-2 * Math.log(random() + 1e-12)) *
    Math.cos(2 * Math.PI * random())
  return TYPICAL_MONTHLY_SPEND.map((t) => ({
    what: t.what,
    monthly: random() < 0.2 ? 0 : t.monthly * Math.exp(0.8 * normal()),
  }))
}

function linesAt(
  catalog: Catalog,
  monthly: number,
  mix: { what: string; monthly: number }[],
): ResolvedLine[] {
  const total = mix.reduce((t, l) => t + l.monthly, 0)
  return resolveSpendLines(
    catalog,
    mix.map((l) =>
      spendLineFor(catalog, l.what, (l.monthly * monthly) / total),
    ),
  )
}

// Up to five cards held and three closed. Seven in ten have their bonus
// posted in the last five years, so many waits are still running.
export function randomWallet(
  catalog: Catalog,
  random: () => number,
  today: string,
): Wallet {
  const month = today.slice(0, 7)
  const bonus = () =>
    random() < 0.7
      ? { bonus_received: addMonthsTo(month, -Math.floor(random() * 60)) }
      : {}
  const ids = randomCards(catalog, random, MOST_CARDS)
  const past = randomCards(catalog, random, MOST_PAST)
  return WalletSchema.parse({
    cards: catalog.cards
      .filter((c) => ids.includes(c.id))
      .map((c) => ({ ...idealHolding(c, today), ...bonus() })),
    past_cards: past
      .filter((id) => !ids.includes(id))
      .map((id) => {
        const got = bonus()
        const since = got.bonus_received ?? addMonthsTo(month, -60)
        const months = Array.from({ length: 60 }, (_, n) =>
          addMonthsTo(since, n),
        ).filter((m) => m <= month)
        return {
          id,
          ...got,
          closed: months[Math.floor(random() * months.length)] ?? month,
        }
      }),
  })
}

// Two years as compareOffers has them, less a bonus it counts that the bank
// likely won't give, or that the window's days don't leave time for.
function realYears(o: OfferSummary, monthly: number): number {
  if (o.plan === null) throw new Error(`no plan for ${o.cardId}`)
  const counted = o.plan.minimumSpend?.reachable ?? true
  const inDays =
    o.days === null || o.spend <= (monthly * 12 * o.days) / 365 + 1e-6
  return counted && (o.ineligible !== null || !inDays)
    ? o.plan.twoYears - o.bonusValue
    : o.plan.twoYears
}

// `each`: how many of the five ranges each wallet is tried at, in turn.
export function sampleOffers(
  catalog: Catalog,
  today: string,
  seed: number,
  count: number,
  each: number = SPENDING_RANGES.length,
): Sample {
  const random = randomFrom(seed)
  const sample: Sample = { rows: [], lists: 0, noneKept: 0 }
  for (let i = 0; i < count; i++) {
    const wallet = randomWallet(catalog, random, today)
    const ids = wallet.cards.map((c) => c.id)
    const past = (wallet.past_cards ?? []).map(
      (c) => `${c.id} ${c.bonus_received || 'no month'}`,
    )
    for (let n = 0; n < each; n++) {
      const range =
        SPENDING_RANGES[(i * each + n) % SPENDING_RANGES.length] ??
        SPENDING_RANGES[0]
      const listed = worthOffers(
        catalog,
        wallet,
        FILTERS,
        today,
        spendingAmounts(catalog, { range: range.id }),
      )
      sample.lists++
      if (listed.keep.length === 0) sample.noneKept++
      const shown = [...listed.keep, ...listed.bonus, ...listed.unlikely]
      const most = range.id === 'over-4000' ? OVER_TOP : range.top
      const monthly = range.low + random() * (most - range.low)
      const mixes = {
        typical: TYPICAL_MONTHLY_SPEND,
        random: randomMix(random),
      }
      for (const mix of ['typical', 'random'] as const) {
        const spending = spendingAmounts(catalog, {
          lines: linesAt(catalog, monthly, mixes[mix]),
        })
        const { lines } = spending.middle
        const real = new Map(
          compareOffers(
            catalog,
            wallet,
            { ...FILTERS, only: shown.map((o) => o.cardId) },
            today,
            { lines, typical: false },
            null,
            worthRuns(catalog, wallet, spending, today).middle,
          ).offers.map((o) => [o.cardId, o]),
        )
        const add = (offers: WorthOffer[], group: SampleRow['group']) => {
          for (const [n, o] of offers.entries()) {
            const found = real.get(o.cardId)
            if (found == null) throw new Error(`no plan for ${o.cardId}`)
            sample.rows.push({
              wallet: ids,
              past,
              range: range.id,
              mix,
              monthly,
              cardId: o.cardId,
              group,
              first: n === 0 && group !== 'unlikely',
              shown: o.plan.twoYears,
              real: realYears(found, monthly),
              realYearTwo: found.plan?.yearTwo ?? 0,
            })
          }
        }
        add(listed.keep, 'keep')
        add(listed.bonus, 'bonus')
        add(listed.unlikely, 'unlikely')
      }
    }
  }
  return sample
}

// What the lists must never do: show a card that loses money over two years
// to someone who buys what a typical household does, or lead a group with
// one that does whatever they buy.
export const losingRows = (rows: SampleRow[]): SampleRow[] =>
  rows.filter((r) => r.real < 0 && (r.mix === 'typical' || r.first))

export const rowText = (r: SampleRow): string =>
  `${r.cardId} (${r.group}${r.first ? ', first' : ''}) shown ${r.shown.toFixed(0)}, really ${r.real.toFixed(0)}: ${r.range}, ${r.monthly.toFixed(0)} a month, ${r.mix} mix, ${r.wallet.join(' + ') || 'no cards'}${r.past.length === 0 ? '' : `, had ${r.past.join(' + ')}`}`
