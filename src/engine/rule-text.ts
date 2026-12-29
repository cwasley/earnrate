import { findMerchant } from '../merchants/resolve.ts'
import type { Card, Credit, IntroRate, Rule } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import {
  categoryPhrase,
  categoryReadsOn,
  choiceName,
  earnText,
  introPeriod,
  listed,
  money,
  num,
  PAYMENT_PHRASES,
  choicePhrase,
  words,
} from './text.ts'

// What a rule or a pick covers, in words, for answers and wallet lists.

// Travel-site bookings ("Flight through Amex Travel") read mid-sentence in
// lower case and plural; brand names ("Airbnb through Amex Travel") keep theirs.
const BOOKING =
  /^(Activity|Attraction|Car rental|Cruise|Flight|Hotel|Vacation rental)\b/

const plural = (kind: string) =>
  kind === 'Activity' ? 'activities' : `${kind.toLowerCase()}s`

export function merchantName(catalog: Catalog, id: string): string {
  const merchant = findMerchant(catalog, id)
  const name = merchant?.name ?? words(id)
  return merchant?.kind === 'booking' ? name.replace(BOOKING, plural) : name
}

export function optionName(
  catalog: Catalog,
  card: Card,
  choiceId: string,
  option: string,
): string {
  const choice = card.choices.find((c) => c.id === choiceId)
  const named = choice?.names?.[option]
  if (named !== undefined) return named
  const o = choice?.options[option]
  if (!o) return words(option)
  const parts = [
    ...o.categories.map((c) => categoryPhrase(catalog, c)),
    ...o.merchants.map((m) => merchantName(catalog, m)),
  ]
  if (o.online) parts.push('online shopping')
  return parts.length > 0 ? listed(parts) : words(option)
}

// A pick in a short line: a long list of stores reads as its option's name
// ("select clothing stores").
export function pickName(
  catalog: Catalog,
  card: Card,
  choiceId: string,
  option: string,
): string {
  const choice = card.choices.find((c) => c.id === choiceId)
  const o = choice?.options[option]
  return (o?.merchants.length ?? 0) > 3 && choice?.names?.[option] === undefined
    ? words(option)
    : optionName(catalog, card, choiceId, option)
}

// A rate paid on one kind of purchase, and there only at the companies the
// bank names: a match with both. Its `what` is the bank's own list.
export const namedOnly = (rule: Pick<Rule, 'match'>): boolean =>
  (rule.match.categories?.length ?? 0) > 0 &&
  (rule.match.merchants?.length ?? 0) > 0

// What a rule covers, as a list of phrases. With the card, a pick reads
// "the 2 categories you pick each quarter" and a rule for every purchase reads
// "every purchase" when it's the card's only one.
export function ruleParts(
  catalog: Catalog,
  rule: Rule,
  card?: Pick<Card, 'rules' | 'choices'>,
  { everyStore = false }: { everyStore?: boolean } = {},
): string[] {
  const m = rule.match
  if (m.any)
    return [
      rule.geography === 'foreign_only'
        ? 'purchases outside the U.S.'
        : rule.min_amount !== undefined
          ? `purchases of ${money(rule.min_amount)} or more`
          : rule.requires?.payment !== undefined
            ? 'purchases'
            : card?.rules.every((r) => r.match.any)
              ? 'every purchase'
              : 'everything else',
    ]
  if (m.choice !== undefined) {
    const choice = card?.choices.find((c) => c.id === m.choice)
    if (!choice) return [`your ${choiceName(m.choice)} picks`]
    return [choicePhrase(choice)]
  }
  const categories = (m.categories ?? []).map((c) => categoryPhrase(catalog, c))
  if (namedOnly(rule)) return [`${listed(categories)} at named companies`]
  if (rule.what !== undefined) return [rule.what]
  const merchants = m.merchants ?? []
  const merchantParts =
    (everyStore ? null : shortenedMerchants(catalog, merchants)) ??
    oneSite(catalog, merchants) ??
    merchants.map((id) => merchantName(catalog, id))
  const parts = [...categories, ...(merchants.length > 0 ? merchantParts : [])]
  if (parts.length > 0) return parts
  return m.mccs?.length
    ? [
        `purchases with category ${m.mccs.length === 1 ? 'code' : 'codes'} ${m.mccs.map(String).join(', ')}`,
      ]
    : [words(rule.id)]
}

// Bookings all through one travel site name it once: "hotels and car
// rentals through Capital One Travel". Null otherwise.
function oneSite(catalog: Catalog, merchants: string[]): string[] | null {
  if (merchants.length < 2) return null
  const names = merchants.map((id) =>
    findMerchant(catalog, id)?.kind === 'booking'
      ? merchantName(catalog, id)
      : '',
  )
  const site = / through .+$/.exec(names[0] ?? '')?.[0]
  if (site === undefined || !names.every((n) => n.endsWith(site))) return null
  return [`${listed(names.map((n) => n.slice(0, -site.length)))}${site}`]
}

// The travel site a rule pays through when it names only bookings there
// (" through Capital One Travel"), else null.
function siteOf(catalog: Catalog, rule: Rule): string | null {
  const m = rule.match
  const merchants = m.merchants ?? []
  if (
    merchants.length === 0 ||
    m.any === true ||
    m.choice !== undefined ||
    (m.categories?.length ?? 0) > 0 ||
    (m.mccs?.length ?? 0) > 0 ||
    rule.what !== undefined
  )
    return null
  const names = merchants.map((id) =>
    findMerchant(catalog, id)?.kind === 'booking'
      ? merchantName(catalog, id)
      : '',
  )
  const site = / through .+$/.exec(names[0] ?? '')?.[0]
  return site !== undefined && names.every((n) => n.endsWith(site))
    ? site
    : null
}

const termsBesides = ({
  id: _,
  match: __,
  note: ___,
  ...rest
}: Rule & { ids?: string[] }) => JSON.stringify({ ...rest, ids: undefined })

// A rule as a list shows it (`listedRules`): the ids it stands for, and the
// companies its rate is kept to.
export type ListedRule = Rule & { ids?: string[]; limits?: string[] }

export type MergedRule = ListedRule & { ids: string[] }

// Splits only at punctuation followed by a space, so "AmexTravel.com"
// stays one word, and never after "U.S."
export const sentencesOf = (note: string | undefined): string[] =>
  (note ?? '')
    .split(/(?<=[.!?])(?<!\bU\.S\.)\s+/)
    .map((s) => s.trim())
    .filter((s) => s !== '')

// A note carries the rule's conditions, so two rules read as one only when
// one note says everything the other does. A rule with no note never takes
// on another's conditions.
function notesAgree(a: string | undefined, b: string | undefined): boolean {
  const as = sentencesOf(a)
  const bs = sentencesOf(b)
  if (as.length === 0 || bs.length === 0) return as.length === bs.length
  return as.every((s) => bs.includes(s)) || bs.every((s) => as.includes(s))
}

// Rules on bookings through one travel site at the same rate and terms read
// as one: "hotels, vacation rentals, car rentals and activities through
// Capital One Travel". Wording only: each rule still decides its own rate.
// The first rule keeps its place and id; `ids` lists every rule merged in,
// and the notes' sentences are kept once each.
export function mergeSiteRules(
  catalog: Catalog,
  rules: readonly ListedRule[],
): MergedRule[] {
  const out: MergedRule[] = []
  for (const rule of rules) {
    const site = siteOf(catalog, rule)
    const into =
      site === null
        ? undefined
        : out.find(
            (o) =>
              siteOf(catalog, o) === site &&
              o.rate === rule.rate &&
              termsBesides(o) === termsBesides(rule) &&
              notesAgree(o.note, rule.note),
          )
    if (!into) {
      out.push({ ...rule, ids: rule.ids ?? [rule.id] })
      continue
    }
    const sentences = [into.note, rule.note].flatMap(sentencesOf)
    const note = [...new Set(sentences)].join(' ')
    Object.assign(into, {
      match: {
        ...into.match,
        merchants: [
          ...new Set([
            ...(into.match.merchants ?? []),
            ...(rule.match.merchants ?? []),
          ]),
        ],
      },
      ids: [...into.ids, rule.id],
      ...(note === '' ? {} : { note }),
    })
  }
  return out
}

// A long list of mostly one kind of store reads as "select streaming
// services": Amex's streaming list also names Audible, which isn't one.
// Null when the list is read out in full.
export function shortenedKind(
  catalog: Catalog,
  merchants: string[],
): string | null {
  const counts = new Map<string, number>()
  for (const id of merchants) {
    const category = findMerchant(catalog, id)?.category
    if (category) counts.set(category, (counts.get(category) ?? 0) + 1)
  }
  const [kind, count = 0] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? []
  return merchants.length > 4 &&
    kind !== undefined &&
    count >= merchants.length * 0.75
    ? kind
    : null
}

export function shortenedMerchants(
  catalog: Catalog,
  merchants: string[],
): string[] | null {
  const kind = shortenedKind(catalog, merchants)
  return kind === null ? null : [`select ${categoryPhrase(catalog, kind)}`]
}

export function ruleWhat(
  catalog: Catalog,
  rule: Rule,
  card?: Pick<Card, 'rules' | 'choices'>,
  options: { everyStore?: boolean } = {},
): string {
  const payment = rule.requires?.payment
  const parts = listed(ruleParts(catalog, rule, card, options))
  const what =
    rule.min_amount === undefined || rule.match.any
      ? parts
      : `${parts}, on purchases of ${money(rule.min_amount)} or more`
  return payment === undefined ? what : `${what} ${PAYMENT_PHRASES[payment]}`
}

// "on dining", "on your picks", "at Costco", "on Walmart+ membership": a
// category's own preposition, "at" for a store unless its data says "on" or
// it's a booking through a travel site ("on hotels through Amex Travel"), and
// a shortened list ("select streaming services") reads like its kind.
export function rulePreposition(catalog: Catalog, rules: Rule[]): 'on' | 'at' {
  const readsOn = (r: Rule) => {
    if (r.match.any === true || r.match.choice !== undefined) return true
    // `what` names kinds of stores.
    if (namedOnly(r))
      return (r.match.categories ?? []).every((c) =>
        categoryReadsOn(catalog, c),
      )
    if (r.what !== undefined) return false
    const merchants = r.match.merchants ?? []
    const kind = shortenedKind(catalog, merchants)
    return (
      (r.match.categories ?? []).every((c) => categoryReadsOn(catalog, c)) &&
      (kind !== null
        ? categoryReadsOn(catalog, kind)
        : merchants.every((id) => {
            const merchant = findMerchant(catalog, id)
            return (
              merchant?.preposition === 'on' || merchant?.kind === 'booking'
            )
          }))
    )
  }
  return rules.length > 0 && rules.every(readsOn) ? 'on' : 'at'
}

// "double every rate for the first year", "an extra 3% cash back on your 3%
// picks for the first year".
export function introWhat(
  catalog: Catalog,
  card: Card,
  intro: IntroRate,
): string {
  const covered = card.rules.filter((r) => intro.rules?.includes(r.id))
  const on =
    intro.rules === undefined
      ? 'every rate'
      : [...new Set(covered.map((r) => ruleWhat(catalog, r, card)))].join('; ')
  const change =
    intro.multiply === undefined
      ? `an extra ${earnText(catalog, intro.add ?? 0, card.currency)} on ${on}`
      : intro.multiply === 2
        ? `double ${on}`
        : `${num(intro.multiply)} times ${on}`
  return `${change} for the ${introPeriod(intro.days)}`
}

// What a merchant credit is named for: "Lululemon", "Disney+, Hulu and ESPN".
// Bookings through a travel site the credit also names go without saying:
// "Capital One Travel", not each kind of booking through it.
export function creditName(catalog: Catalog, credit: Credit): string {
  return credit.listed
    ? credit.listed.name
    : listed(creditPlaces(catalog, credit))
}

function creditPlaces(catalog: Catalog, credit: Credit): string[] {
  const ids = credit.match?.merchants ?? []
  const portals = ids
    .map((m) => findMerchant(catalog, m))
    .filter((m) => m?.kind === 'portal')
    .map((m) => ` through ${m?.name ?? ''}`)
  const merchants = ids.filter((m) => {
    const merchant = findMerchant(catalog, m)
    return !(
      merchant?.kind === 'booking' &&
      portals.some((p) => merchant.name.endsWith(p))
    )
  })
  return [
    ...merchants.map((m) => merchantName(catalog, m)),
    ...(credit.match?.categories ?? []).map((c) => categoryPhrase(catalog, c)),
  ]
}

// A short name for a list of credits: the first store a credit names
// ("Grubhub" for the dining credit at five chains); creditName has them all.
export function creditLabel(catalog: Catalog, credit: Credit): string {
  const [first, ...more] = credit.match?.merchants ?? []
  return first === undefined || more.length === 0
    ? creditName(catalog, credit)
    : merchantName(catalog, first)
}

// A credit's tile on a card page, alone with its dollars: the bank's own
// name for it ("Uber Cash"), else where it pays, the first and a count past
// two ("Grubhub and 4 more").
export function creditTileLabel(
  catalog: Catalog,
  credit: Credit,
  called: string | null,
): string {
  if (called !== null) return called
  if (credit.listed) return credit.listed.name
  const [first, ...more] = creditPlaces(catalog, credit)
  return first === undefined || more.length < 2
    ? creditName(catalog, credit)
    : `${first} and ${String(more.length)} more`
}

// "at Lululemon", "at restaurants", "on travel", "on Walmart+ membership":
// the category's or merchant's own preposition. A listed credit says its own.
export const creditWhere = (catalog: Catalog, credit: Credit) =>
  credit.listed
    ? `on ${credit.listed.on}`
    : `${
        (credit.match?.categories ?? []).some((c) =>
          categoryReadsOn(catalog, c),
        ) ||
        (credit.match?.merchants ?? []).some(
          (m) => findMerchant(catalog, m)?.preposition === 'on',
        )
          ? 'on'
          : 'at'
      } ${creditName(catalog, credit)}`
