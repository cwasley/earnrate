import { createHash } from 'node:crypto'
import { membershipName } from '../../src/engine/memberships.ts'
import {
  choicePeriod,
  periodKey,
  type Period,
} from '../../src/engine/periods.ts'
import { VALUATION_PROFILES } from '../../src/engine/profiles.ts'
import { optionName, ruleWhat } from '../../src/engine/rule-text.ts'
import { membershipsFor } from '../../src/engine/setup.ts'
import {
  currencyName,
  listed,
  longDate,
  money,
  num,
  words,
} from '../../src/engine/text.ts'
import type { MerchantResolution, Purchase } from '../../src/engine/types.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import type { Card, Rule } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'
import { BENCH_DATE, type BenchCase, type HeldCard } from './cases.ts'

export type BuiltCase = {
  wallet: Wallet
  purchase: Purchase
  merchant: MerchantResolution
}

export const caseDate = (c: BenchCase) => c.date ?? BENCH_DATE

export function cardOf(catalog: Catalog, id: string): Card {
  const card = catalog.cards.find((k) => k.id === id)
  if (!card) throw new Error(`unknown card ${id}`)
  return card
}

type CapUse = { period: Period; rules: Rule[] }

// The cap a wallet's cap_usage key names: a shared cap, or a rule's own.
function capFor(card: Card, key: string, date: string): CapUse {
  const shared = card.caps.find((c) => c.id === key)
  if (shared)
    return {
      period: shared.period,
      rules: card.rules.filter(
        (r) =>
          r.cap === key &&
          (r.valid_from === undefined || r.valid_from <= date) &&
          (r.valid_to === undefined || r.valid_to >= date) &&
          r.requires?.membership === undefined,
      ),
    }
  const rule = card.rules.find((r) => r.id === key)
  if (rule && typeof rule.cap === 'object')
    return { period: rule.cap.period, rules: [rule] }
  throw new Error(`${card.id} has no cap ${key}`)
}

function heldToWallet(catalog: Catalog, held: HeldCard, date: string) {
  const card = cardOf(catalog, held.id)
  const capUsage = Object.fromEntries(
    Object.entries(held.spent ?? {}).map(([key, spent]) => {
      const period = periodKey(capFor(card, key, date).period, date, null)
      if (period === null) throw new Error(`${card.id}: no period for ${key}`)
      return [key, { period, spent }]
    }),
  )
  const pickPeriod = choicePeriod(card)
  return {
    id: held.id,
    cap_usage: capUsage,
    activated: held.activated ?? [],
    ...(held.picks === undefined
      ? {}
      : {
          chosen: {
            period: periodKey(pickPeriod ?? 'calendar_year', date, null),
            picks: held.picks,
          },
        }),
  }
}

export function buildCase(catalog: Catalog, c: BenchCase): BuiltCase {
  const date = caseDate(c)
  const wallet = WalletSchema.parse({
    memberships: c.memberships ?? [],
    valuations:
      c.valuation === undefined ? {} : { ...VALUATION_PROFILES[c.valuation] },
    cards: c.cards.map((h) => heldToWallet(catalog, h, date)),
  })
  const purchase: Purchase = {
    merchant: c.merchant,
    amount: c.amount ?? null,
    channel: c.channel ?? null,
    date,
    country: c.country ?? 'US',
    payment: c.payment ?? null,
  }
  return {
    wallet,
    purchase,
    merchant: resolvePlace(catalog, c.merchant, purchase.channel),
  }
}

const PERIOD_WORDS: Record<Period, string> = {
  month: 'this month',
  quarter: 'this quarter',
  half_year: 'this half of the year',
  calendar_year: 'this year',
  cardmember_year: 'this card year',
}

function capWhat(catalog: Catalog, card: Card, rules: Rule[]): string {
  return listed(
    rules.map((r) =>
      r.match.choice === undefined
        ? ruleWhat(catalog, r, card)
        : `my ${words(r.match.choice)} picks`,
    ),
  )
}

// One line per card, in the person's words: picks, activations, spending.
function cardLine(catalog: Catalog, held: HeldCard, date: string): string {
  const card = cardOf(catalog, held.id)
  const extras: string[] = []
  for (const [choiceId, options] of Object.entries(held.picks ?? {})) {
    const choice = card.choices.find((ch) => ch.id === choiceId)
    if (!choice) throw new Error(`${card.id} has no choice ${choiceId}`)
    const when =
      choice.period === 'until_changed' ? '' : ` ${PERIOD_WORDS[choice.period]}`
    extras.push(
      `${words(choiceId)} pick${when}: ${listed(options.map((o) => optionName(catalog, card, choiceId, o)))}`,
    )
  }
  // Says whether this quarter's bonus is on without naming its categories:
  // knowing them is part of the question.
  const current = card.rules.filter(
    (r) =>
      r.requires?.activation === true &&
      (r.valid_from === undefined || r.valid_from <= date) &&
      (r.valid_to === undefined || r.valid_to >= date),
  )
  if (current.length > 0)
    extras.push(
      current.some((r) => held.activated?.includes(r.id))
        ? "I activated this quarter's bonus categories"
        : "I haven't activated this quarter's bonus categories",
    )
  for (const [key, spent] of Object.entries(held.spent ?? {})) {
    const cap = capFor(card, key, date)
    extras.push(
      `I've already spent ${money(spent)} on it ${PERIOD_WORDS[cap.period]} on ${capWhat(catalog, card, cap.rules)}`,
    )
  }
  return extras.length === 0 ? card.name : `${card.name} (${extras.join('; ')})`
}

function valuationLine(catalog: Catalog, c: BenchCase): string {
  const currencies = [
    ...new Set(c.cards.map((h) => cardOf(catalog, h.id).currency)),
  ].filter((id) => id !== 'cash')
  if (currencies.length === 0) return 'All my cards earn cash back.'
  const profile =
    c.valuation === undefined ? null : VALUATION_PROFILES[c.valuation]
  const value = (id: string) => {
    const set = profile?.[id as keyof typeof profile]
    return set ?? catalog.currencies.find((k) => k.id === id)?.value_cents ?? 1
  }
  const parts = currencies.map(
    (id) => `${currencyName(catalog, id)} at ${num(value(id))}¢ each`,
  )
  return profile === null
    ? `I count points and miles at their cash value: ${listed(parts)}.`
    : `I transfer points to airline and hotel partners, so I value ${listed(parts)}.`
}

function membershipLines(catalog: Catalog, c: BenchCase): string[] {
  const held = c.memberships ?? []
  const lines: string[] = []
  if (held.length > 0)
    lines.push(
      `Memberships I have: ${held.map((m) => membershipName(catalog, m)).join(', ')}.`,
    )
  const missing = [
    ...new Set(c.cards.flatMap((h) => membershipsFor(cardOf(catalog, h.id)))),
  ].filter((m) => !held.includes(m))
  if (missing.length > 0)
    lines.push(
      `I don't have: ${missing.map((m) => membershipName(catalog, m)).join(', ')}.`,
    )
  return lines
}

const REGION = new Intl.DisplayNames(['en'], { type: 'region' })

// Where and how the person is paying, said before the question.
function contextLines(c: BenchCase): string[] {
  const lines: string[] = []
  if (c.country !== undefined && c.country !== 'US')
    lines.push(
      `I'm in ${REGION.of(c.country) ?? c.country}, paying in the local currency.`,
    )
  if (c.payment === 'apple-pay') lines.push("I'll pay with Apple Pay.")
  return lines
}

function purchaseLine(c: BenchCase, merchant: MerchantResolution): string {
  const amount = c.amount === undefined ? '' : ` ${money(c.amount)}`
  const place =
    merchant.source === 'category'
      ? `at ${/^[aeiou]/i.test(c.merchant) ? 'an' : 'a'} ${singular(c.merchant)}`
      : `at ${c.merchant}`
  const channel =
    c.channel === 'online'
      ? ', online'
      : c.channel === 'in_store'
        ? ', in store'
        : ''
  return `Which of my cards should I use to pay${amount} ${place}${channel}?`
}

// "restaurants" reads "a restaurant"; the category words cases use.
const singular = (text: string) =>
  text === 'groceries'
    ? 'supermarket'
    : text.endsWith('s') && !text.endsWith('ss')
      ? text.slice(0, -1)
      : text

// The cards in the order the question lists them: shuffled by case, so the
// best card's place in the list says nothing about it.
export function listedCards(c: BenchCase): HeldCard[] {
  const rank = (h: HeldCard) =>
    createHash('sha256').update(`${c.id}:${h.id}`).digest('hex')
  return [...c.cards].sort((a, b) => rank(a).localeCompare(rank(b)))
}

export function questionText(catalog: Catalog, c: BenchCase): string {
  const date = caseDate(c)
  const { merchant } = buildCase(catalog, c)
  return [
    `Today is ${longDate(date)}.`,
    'My credit cards:',
    ...listedCards(c).map((h) => `- ${cardLine(catalog, h, date)}`),
    ...membershipLines(catalog, c),
    valuationLine(catalog, c),
    ...contextLines(c),
    '',
    purchaseLine(c, merchant),
  ].join('\n')
}
