import { parseArgs } from 'node:util'
import { CLI_NAME } from '../brand.ts'
import {
  isValuationProfile,
  type ValuationProfile,
} from '../engine/profiles.ts'
import { knownMemberships } from '../engine/setup.ts'
import {
  rangeForMonthly,
  SPENDING_RANGES,
  type SpendingRangeId,
} from '../engine/spending-range.ts'
import { lowerFirst, SAY_ABROAD } from '../engine/text.ts'
import type { Channel } from '../engine/types.ts'
import { resolvePlace } from '../merchants/resolve.ts'
import { countryProblem } from '../schema/common.ts'
import { countryCode } from '../schema/country-code.ts'
import type { Catalog } from '../schema/catalog.ts'
import { PaymentMethod } from '../schema/card.ts'

// The CLI's way to say a purchase is abroad, where answers say "say so".
const SAY_ABROAD_CLI =
  "If you're paying outside the U.S., add --country with the country's two-letter code (like --country FR) and foreign fees are counted."

export const withCountryOption = (assumptions: string[]) =>
  assumptions.map((a) => a.replace(SAY_ABROAD, SAY_ABROAD_CLI))

export type CliOptions = {
  merchant: string
  amount: number | null
  // Every word as typed, the last included: whether a store's own name ends
  // in that number ("Phillips 66") is known only once the catalog is loaded.
  typed: string
  channel: Channel | null
  valuation: ValuationProfile | null
  date: string | null
  country: string
  countryGiven: boolean
  port: string | null // checked against the catalog once it's loaded
  payment: PaymentMethod | null
  json: boolean
  all: boolean
  category: string | null // checked against the catalog once it's loaded
  llm: boolean | null // null: follow the environment
  cards: string[] | null // card ids named for this answer instead of the wallet
  members: string[]
  // For named cards: credits enrolled in, credits not used and opening
  // dates, by card id.
  enrolled: Record<string, string[]>
  skipped: Record<string, string[]>
  opened: Record<string, string>
}

type ParsedArgs =
  | { kind: 'help' }
  | { kind: 'run'; options: CliOptions }
  | { kind: 'error'; message: string }

// Shared by every subcommand, so each flag means the same thing everywhere.
// A string result is the error to show.

const LOOKS_LIKE_AMOUNT = /^\$?[\d,]*\.?\d+(e[+-]?\d+)?$/i
const AMOUNT = /^\$?(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/

const USE_DOLLARS = 'Use dollars, like 80 or 12.50.'

function parseAmount(text: string): number | string {
  if (!AMOUNT.test(text)) {
    return `"${text}" isn't an amount. ${USE_DOLLARS}`
  }
  const amount = Number(text.replace(/[$,]/g, ''))
  return amount > 0 ? amount : 'The amount must be more than $0.'
}

// A trailing number is the amount only when something comes before it, so
// a merchant named "76" still works on its own.
export function splitAmount(
  positionals: string[],
): { text: string; amount: number | null; typed: string } | string {
  const typed = positionals.join(' ').trim()
  const words = typed.split(/\s+/)
  const last = words.at(-1)
  let amount: number | null = null
  if (words.length > 1 && last !== undefined && LOOKS_LIKE_AMOUNT.test(last)) {
    const result = parseAmount(last)
    if (typeof result === 'string') return result
    amount = result
    words.pop()
  }
  return { text: words.join(' ').trim(), amount, typed }
}

const ORDINAL = /^\d+(st|nd|rd|th)$/i

// "costco 12x": a last word that starts like an amount, isn't one, and
// changes nothing about the store it follows.
export function ignoredAmountText(
  catalog: Catalog,
  text: string,
): string | null {
  const [, store, word] = /^(.*\S)\s+(\$?\d\S*)$/.exec(text) ?? []
  if (store === undefined || word === undefined) return null
  if (ORDINAL.test(word) || AMOUNT.test(word)) return null
  const without = resolvePlace(catalog, store, null)
  return without.source !== 'none' &&
    without.resolvedName === resolvePlace(catalog, text, null).resolvedName
    ? `Ignored "${word}": it isn't an amount. ${USE_DOLLARS}`
    : null
}

export function dateProblem(text: string | undefined): string | null {
  if (text === undefined) return null
  const date = new Date(`${text}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(text) &&
    !Number.isNaN(date.getTime()) &&
    date.toISOString().startsWith(text)
    ? null
    : `"${text}" isn't a date. Use YYYY-MM-DD.`
}

export function valuationProblem(text: string | undefined): string | null {
  return text === undefined || isValuationProfile(text)
    ? null
    : `Unknown valuation "${text}". Use flat or points-heavy.`
}

// An option's line in a help whose descriptions start `column` characters in.
export const monthlyHelp = (column: number) =>
  `${'--monthly <dollars>'.padEnd(column - 2)}About what goes on your cards a month, in total. Counts
${' '.repeat(column)}as one of five ranges, like ${lowerFirst(SPENDING_RANGES[0].name)} or ${SPENDING_RANGES[1].name}.`

// "1500", "$1,500".
export function monthlyOf(
  text: string | undefined,
): { range: SpendingRangeId | null } | { problem: string } {
  if (text === undefined) return { range: null }
  const monthly = /^\$?(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(text)
    ? Number(text.replace(/[$,]/g, ''))
    : 0
  return monthly > 0
    ? { range: rangeForMonthly(monthly) }
    : {
        problem: `"${text}" isn't an amount in dollars a month, like --monthly 1500.`,
      }
}

export function membershipProblem(
  catalog: Catalog,
  members: string[],
): string | null {
  const known = knownMemberships(catalog)
  const unknown = members.filter((m) => !known.includes(m))
  return unknown.length === 0
    ? null
    : `Unknown membership "${unknown.join('", "')}". Use one of: ${known.join(', ')}.`
}

export const PAYING_HELP = `--paying <how>         card, apple-pay, google-pay or paypal. Rates that need
                         one (Apple Pay on Apple Card) count only when you say.`

export function paymentOf(
  text: string | undefined,
): { payment: PaymentMethod | null } | { problem: string } {
  if (text === undefined) return { payment: null }
  const parsed = PaymentMethod.safeParse(text.toLowerCase())
  return parsed.success
    ? { payment: parsed.data }
    : {
        problem: `Unknown way of paying "${text}". Use one of: ${PaymentMethod.options.join(', ')}.`,
      }
}

export const BOTH_CHANNELS = 'Pick --online or --in-store, not both.'

export function channelOf(values: {
  online?: boolean | undefined
  'in-store'?: boolean | undefined
}): Channel | null {
  return values.online ? 'online' : values['in-store'] ? 'in_store' : null
}

export function cardList(text: string | undefined): string[] | null {
  return text === undefined
    ? null
    : text
        .split(',')
        .map((c) => c.trim())
        .filter((c) => c !== '')
}

// Node's parser errors in one plain line: "earnrate best doesn't take
// --cards.", "An amount can't be negative (-5)."
export function optionErrorText(
  e: unknown,
  command: string | null,
  argv: readonly string[] = [],
): string {
  const message = e instanceof Error ? e.message : String(e)
  const unknown = /^Unknown option '([^']+)'/.exec(message)?.[1]
  const option = /^Option '(?:-\w, )?(-[^' ]+)/.exec(message)?.[1]
  if (option !== undefined && message.endsWith('argument missing'))
    return `${option} needs a value.`
  if (option !== undefined && message.endsWith('does not take an argument'))
    return `${option} doesn't take a value.`
  if (unknown === undefined) return message
  // Node names only "-0" of "-0.5".
  if (/^-\d/.test(unknown))
    return `An amount can't be negative (${argv.find((a) => a.startsWith(unknown) && /^-[\d.,$]+$/.test(a)) ?? unknown}).`
  return `${CLI_NAME}${command === null ? '' : ` ${command}`} doesn't take ${unknown}.`
}

export function parseCliArgs(argv: string[]): ParsedArgs {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      allowNegative: true,
      options: {
        online: { type: 'boolean' },
        'in-store': { type: 'boolean' },
        valuation: { type: 'string' },
        date: { type: 'string' },
        country: { type: 'string' },
        port: { type: 'string' },
        paying: { type: 'string' },
        json: { type: 'boolean' },
        category: { type: 'string' },
        all: { type: 'boolean' },
        llm: { type: 'boolean' },
        cards: { type: 'string' },
        member: { type: 'string', multiple: true },
        enrolled: { type: 'string', multiple: true },
        'skipped-credits': { type: 'string', multiple: true },
        opened: { type: 'string', multiple: true },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch (e) {
    return { kind: 'error', message: optionErrorText(e, null, argv) }
  }
  const { values, positionals } = parsed
  if (values.help) return { kind: 'help' }

  const split = splitAmount(positionals)
  if (typeof split === 'string') return { kind: 'error', message: split }
  const { text: merchant, amount, typed } = split
  if (merchant === '') {
    return { kind: 'error', message: 'Name a store, like "whole foods".' }
  }

  if (values.online && values['in-store'])
    return { kind: 'error', message: BOTH_CHANNELS }
  const problem = valuationProblem(values.valuation) ?? dateProblem(values.date)
  if (problem !== null) return { kind: 'error', message: problem }
  const valuation =
    values.valuation !== undefined && isValuationProfile(values.valuation)
      ? values.valuation
      : null

  if (values.country !== undefined && values.port !== undefined)
    return { kind: 'error', message: 'Pick --country or --port, not both.' }
  const country = countryCode(values.country ?? 'US')
  if (country === null)
    return { kind: 'error', message: countryProblem(values.country ?? '') }

  const paying = paymentOf(values.paying)
  if ('problem' in paying) return { kind: 'error', message: paying.problem }

  const cards = cardList(values.cards)
  const perCard = (
    flag: 'enrolled' | 'skipped-credits' | 'opened',
    example: string,
  ) => {
    const out: Record<string, string> = {}
    for (const pair of values[flag] ?? []) {
      const [id = '', value = ''] = pair.split('=')
      if (id.trim() === '' || value.trim() === '')
        return `--${flag} takes <card>=<${flag === 'opened' ? 'date' : 'credits'}>, like ${example}.`
      if (!cards?.includes(id.trim()))
        return `--${flag} is for a card named with --cards; ${id.trim()} isn't one.`
      out[id.trim()] = value.trim()
    }
    return out
  }
  const enrolled = perCard('enrolled', 'amex-platinum=lululemon')
  if (typeof enrolled === 'string') return { kind: 'error', message: enrolled }
  const skipped = perCard('skipped-credits', 'amex-gold=dunkin')
  if (typeof skipped === 'string') return { kind: 'error', message: skipped }
  const opened = perCard('opened', 'discover-it-cash-back=2026-03-04')
  if (typeof opened === 'string') return { kind: 'error', message: opened }

  return {
    kind: 'run',
    options: {
      merchant,
      amount,
      typed,
      channel: channelOf(values),
      valuation,
      date: values.date ?? null,
      country,
      countryGiven: values.country !== undefined,
      port: values.port ?? null,
      payment: paying.payment,
      json: values.json ?? false,
      all: values.all ?? false,
      category: values.category ?? null,
      llm: values.llm ?? null,
      cards,
      members: values.member ?? [],
      enrolled: creditLists(enrolled),
      skipped: creditLists(skipped),
      opened,
    },
  }
}

const creditLists = (byCard: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(byCard).map(([id, list]) => [
      id,
      list
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean),
    ]),
  )
