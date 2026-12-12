import type {
  Card,
  Credit,
  Milestone,
  Rule,
  WelcomeOfferSchema,
} from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Change, ChangeSubject, Release } from '../schema/changes.ts'
import type { z } from 'zod'
import { cardChecked } from './checked.ts'
import { membershipName } from './memberships.ts'
import { milestonePays } from './milestones.ts'
import { offerTerms } from './offers.ts'
import { findMerchant } from '../merchants/resolve.ts'
import { categoryMatches } from './evaluate.ts'
import { creditName, rulePreposition, ruleWhat } from './rule-text.ts'
import {
  bareRate,
  creditBack,
  creditCalled,
  currencyName,
  dateRange,
  earnText,
  listed,
  MILESTONE_PERIODS,
  money,
  pct,
  possessive,
  shortCardName,
  shortDate,
  wholeDollars,
} from './text.ts'

// A membership tier's rate changed in the same release as the card's own
// rate on the same purchases (Atmos Business' 2.2x with a Bank of America
// account beside its 2x): said in the base change's line, not its own.
export type TierChange = { membership: string; was: unknown; now: unknown }

export type DatedChange = {
  version: string
  date: string // when it reached the data
  change: Change & { tier?: TierChange }
}

// Newest first, with each membership tier's rate change merged into its
// base rate's.
export function datedChanges(releases: Release[]): DatedChange[] {
  return releases
    .flatMap((r) =>
      mergeTiers(r.changes).map((change) => ({
        version: r.version,
        date: change.date ?? r.date,
        change,
      })),
    )
    .sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1))
}

type RuleValue = Pick<Rule, 'match' | 'exclude' | 'requires'>

// A whole rule's value (`rules.dining`), so its match is the one that
// changed, not today's.
function changedRule(change: Change): RuleValue | null {
  const parts = change.field?.split('.') ?? []
  if (change.cause !== 'issuer' || parts.length !== 2 || parts[0] !== 'rules')
    return null
  const value = change.now ?? change.was
  return isRecord(value) && isRecord(value.match)
    ? (value as unknown as RuleValue)
    : null
}

function mergeTiers(changes: Change[]): (Change & { tier?: TierChange })[] {
  const merged = new Set<Change>()
  const tiers = new Map<Change, TierChange>()
  for (const tier of changes) {
    const rule = changedRule(tier)
    const membership = rule?.requires?.membership
    if (rule === null || membership === undefined) continue
    const base = changes.find((c) => {
      const other = changedRule(c)
      return (
        c !== tier &&
        !tiers.has(c) &&
        other !== null &&
        other.requires?.membership === undefined &&
        c.cards?.[0] === tier.cards?.[0] &&
        c.date === tier.date &&
        c.source === tier.source &&
        JSON.stringify(other.match) === JSON.stringify(rule.match) &&
        JSON.stringify(other.exclude) === JSON.stringify(rule.exclude) &&
        (c.was === null) === (tier.was === null) &&
        (c.now === null) === (tier.now === null)
      )
    })
    if (base === undefined) continue
    merged.add(tier)
    tiers.set(base, { membership, was: tier.was, now: tier.now })
  }
  return changes
    .filter((c) => !merged.has(c))
    .map((c) => {
      const tier = tiers.get(c)
      return tier === undefined ? c : { ...c, tier }
    })
}

export const issuerChanges = (releases: Release[]) =>
  datedChanges(releases).filter((d) => d.change.cause === 'issuer')

// A new end date for a welcome offer changes nothing for someone who has
// the card already. Installed iPhone apps' engines word it as an offer
// change ("$0 → $0"), so the app's download leaves it out too.
export const offerEndDateChange = (c: Change) =>
  c.field === 'welcome_offer.valid_to'

// What a cardholder's to-do list tells them about: an issuer changing a
// card's terms, or earnrate fixing its own mistake about a card.
export const holderNews = (c: Change) =>
  (c.cause === 'issuer' || c.cause === 'correction') &&
  c.cards !== undefined &&
  !offerEndDateChange(c)

// The releases cut down to those changes, for the catalog the engine runs on.
export function holderReleases(releases: Release[]): Release[] {
  return releases.flatMap((r) => {
    const changes = r.changes.filter(holderNews)
    return changes.length === 0 ? [] : [{ ...r, changes }]
  })
}

// The day a cardholder could first have heard of it.
export const changeSeen = (d: DatedChange) => d.change.detected ?? d.date

export function subjectOf(
  catalog: Catalog,
  kind: ChangeSubject,
  id: string,
): unknown {
  switch (kind) {
    case 'cards':
      return catalog.cards.find((c) => c.id === id)
    case 'merchants':
      return [...catalog.merchants.seed, ...catalog.merchants.overrides].find(
        (m) => m.id === id,
      )
    case 'categories':
      return catalog.categories.find((c) => c.id === id)
    case 'currencies':
      return catalog.currencies.find((c) => c.id === id)
    case 'memberships':
      return catalog.memberships.find((m) => m.id === id)
    case 'issuers':
      return catalog.issuers.find((i) => i.id === id)
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

// `rules.amazon.rate` on a card: list items are found by their id.
export function fieldValue(subject: unknown, field: string | undefined) {
  if (field === undefined) return subject
  let value = subject
  for (const step of field.split('.')) {
    if (Array.isArray(value))
      value = value.find((item) => isRecord(item) && item.id === step)
    else if (isRecord(value)) value = value[step]
    else return undefined
  }
  return value
}

type Offer = z.output<typeof WelcomeOfferSchema>

const NO_SPEND = ' with no spending required'
// Mid-sentence: "up to 80,000 points".
const lower = (text: string) => text.replace(/^Up to /, 'up to ')

// Only the part that changed is said twice: "$150 → $200 with no spending
// required", "80,000 points after $3,000 … → after $2,000 …".
function offerChange(catalog: Catalog, card: Card, was: Offer, now: Offer) {
  const units = currencyName(catalog, card.currency)
  const terms = (o: Offer) => lower(offerTerms(o, units))
  const amount = (o: Offer) =>
    lower(offerTerms({ ...o, spend: 0, months: 1 }, units)).slice(
      0,
      -NO_SPEND.length,
    )
  const tail = (o: Offer) => terms(o).slice(amount(o).length)
  if (tail(was) === tail(now)) return `${amount(was)} → ${terms(now)}`
  if (amount(was) === amount(now)) return `${terms(was)} → ${tail(now).trim()}`
  return `${terms(was)} → ${terms(now)}`
}

// A new rule's dates, so a rate that starts later doesn't read as today's:
// ", Jan 1 – Mar 31, 2027, once activated", ", from Jan 1, 2027".
function ruleDates(now: unknown, rule: Rule): string {
  if (!isRecord(now) || typeof now.valid_from !== 'string') return ''
  const to = typeof now.valid_to === 'string' ? now.valid_to : null
  const when =
    to === null
      ? `from ${shortDate(now.valid_from)}`
      : dateRange(now.valid_from, to)
  return `, ${when}${rule.requires?.activation === true ? ', once activated' : ''}`
}

// Whether, without `rule`, its purchases earned the card's everyday rate:
// no other rule in force over the same days covers any of its purchases,
// whether that rule is wider (dining over coffee shops), narrower (hotels
// under travel) or a store whose category overlaps its own. A rule on picks
// or on everything isn't said either way, nor one beside a rule on store
// codes.
function earnedBase(catalog: Catalog, card: Card, rule: Rule): boolean {
  const m = rule.match
  if (m.any === true || m.choice !== undefined) return false
  const merchants = m.merchants ?? []
  const own = m.categories ?? []
  const categoryOf = (id: string) => {
    const category = findMerchant(catalog, id)?.category
    return category === undefined ? [] : [category]
  }
  const categories = [...own, ...merchants.flatMap(categoryOf)]
  if (merchants.length === 0 && categories.length === 0) return false
  const from = rule.valid_from ?? ''
  const to = rule.valid_to ?? '9999-12-31'
  return card.rules.every((other) => {
    if (other.id === rule.id) return true
    if ((other.valid_to ?? '9999-12-31') < from) return true
    if ((other.valid_from ?? '') > to) return true
    const o = other.match
    if (o.any === true || o.choice !== undefined) return false
    if ((o.mccs?.length ?? 0) > 0) return false
    const theirs = o.merchants ?? []
    if (theirs.some((id) => merchants.includes(id))) return false
    const overlap = (a: string, b: string) =>
      categoryMatches(a, b) || categoryMatches(b, a)
    if (
      theirs
        .flatMap(categoryOf)
        .some((c) => own.some((mine) => overlap(mine, c)))
    )
      return false
    return !(o.categories ?? []).some(
      (c) =>
        categories.some((mine) => categoryMatches(c, mine)) ||
        own.some((mine) => categoryMatches(mine, c)),
    )
  })
}

const feeWords = (fee: unknown) =>
  typeof fee === 'number' ? (fee === 0 ? 'none' : money(fee)) : 'not on file'

// "Prime Visa's welcome offer: $150 → $200 with no spending required": one
// plain line for an issuer change, from its old and new values.
export function changeHeadline(
  catalog: Catalog,
  change: Change & { tier?: TierChange },
): string {
  const id = change.cards?.[0] ?? ''
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(`no headline for a change to ${id}`)
  return `${possessive(card.short_name ?? shortCardName(card.name))} ${changeWhat(catalog, change)}`
}

// The headline after the card's name: "welcome offer: $150 → $200 …".
export function changeWhat(
  catalog: Catalog,
  change: Change & { tier?: TierChange },
): string {
  const id = change.cards?.[0] ?? ''
  const card = catalog.cards.find((c) => c.id === id)
  if (!card || change.field === undefined)
    throw new Error(`no headline for a change to ${id}`)
  const [kind, item, part] = change.field.split('.')
  const { was, now } = change
  const refuse = () =>
    new Error(`no headline for a bank change to ${change.field ?? ''}`)
  switch (kind) {
    case 'welcome_offer':
      // The issuer moved the offer's end date (an extension): same terms.
      if (item === 'valid_to') {
        const day = (v: unknown) =>
          typeof v === 'string' ? shortDate(v) : 'none'
        return `welcome offer end date: ${day(was)} → ${day(now)}`
      }
      // A note or other part of the offer has no old and new terms to show.
      if (item !== undefined) throw refuse()
      if (was === null) return `new welcome offer: ${terms(now)}`
      if (now === null) return `welcome offer ended: ${terms(was)}`
      return `welcome offer: ${offerChange(catalog, card, was as Offer, now as Offer)}`
    case 'annual_fee':
    case 'first_year_fee':
      return `${kind === 'annual_fee' ? 'annual fee' : 'first-year fee'}: ${feeWords(was)} → ${feeWords(now)}`
    case 'foreign_transaction_fee': {
      const fee = (v: unknown) =>
        typeof v === 'number' ? (v === 0 ? 'none' : pct(v)) : 'not on file'
      return `foreign transaction fee: ${fee(was)} → ${fee(now)}`
    }
    case 'applications_closed':
      return `applications closed ${shortDate(String(now))}`
    case 'rules': {
      if (part !== undefined && part !== 'rate') throw refuse()
      const rule = (card.rules.find((r) => r.id === item) ?? now ?? was) as Rule
      const rateOf = (v: unknown) =>
        typeof v === 'number' ? v : (v as Rule).rate
      const tier = change.tier
      const none = earnedBase(catalog, card, rule)
        ? `${earnText(catalog, card.base_rate, card.currency)} (its everyday rate)`
        : 'none'
      const rate = (v: unknown, t: unknown) =>
        v === null
          ? none
          : `${earnText(catalog, rateOf(v), card.currency)}${tier === undefined || t === null ? '' : ` (${bareRate(rateOf(t), card.currency)} with ${membershipName(catalog, tier.membership)})`}`
      return `rate ${rulePreposition(catalog, [rule])} ${ruleWhat(catalog, rule, card)}: ${rate(was, tier?.was ?? null)} → ${rate(now, tier?.now ?? null)}${ruleDates(now, rule)}`
    }
    case 'milestones': {
      if (part !== undefined) throw refuse()
      const m = (card.milestones.find((x) => x.id === item) ??
        now ??
        was) as Milestone
      const pays = (v: unknown) =>
        v === null ? 'none' : milestonePays(v as Milestone)
      return `${wholeDollars(m.spend)} ${MILESTONE_PERIODS[m.period]} spend bonus: ${pays(was)} → ${pays(now)}`
    }
    case 'credits': {
      if (part !== undefined) throw refuse()
      const credit = (card.credits.find((c) => c.id === item) ??
        now ??
        was) as Credit
      const back = (v: unknown) =>
        v === null ? 'none' : creditBack(v as Credit)
      return `${creditCalled({ name: creditName(catalog, credit) })}: ${back(was)} → ${back(now)}`
    }
  }
  throw refuse()

  function terms(o: unknown) {
    return lower(
      offerTerms(o as Offer, currencyName(catalog, card?.currency ?? '')),
    )
  }
}

const sentence = (t: string) => (/[.!?]["')]?$/.test(t) ? t : `${t}.`)

// How long a change stays on a cardholder's to-do list.
export const HOLDER_NEWS_DAYS = 60

// The card page's "Recent changes", which lists earnrate's recent
// corrections too, so a to-do line can link there.
export const RECENT_CHANGES_ID = 'recent-changes'
export const cardChangesUrl = (cardId: string) =>
  `https://earnrate.dev/cards/${cardId}#${RECENT_CHANGES_ID}`

const issuerOf = (catalog: Catalog, cardId: string) => {
  const card = catalog.cards.find((c) => c.id === cardId)
  return catalog.issuers.find((i) => i.id === card?.issuer)?.name ?? ''
}

const sourceText = (url: string | undefined) =>
  url === undefined ? '' : ` Source: ${url}`

// A to-do line about an issuer's change to a held card: the old and new
// terms and the issuer's page. A welcome offer's is only for a bonus being
// tracked from the published offer, whose tracking now uses the new terms.
export function holderChangeText(catalog: Catalog, d: DatedChange): string {
  const { change } = d
  const issuer = issuerOf(catalog, change.cards?.[0] ?? '')
  const source = sourceText(change.source)
  const headline = sentence(changeHeadline(catalog, change))
  const effective =
    change.effective === undefined
      ? ''
      : `, effective ${shortDate(change.effective)}`
  const kind = change.field?.split('.')[0]
  if (kind === 'welcome_offer')
    return `${headline} ${issuer} changed it for new applicants${effective}; earnrate now tracks your welcome bonus at the new terms, so set yours if you got the old offer.${source}`
  if (kind === 'applications_closed') return `${headline}${source}`
  return `${headline} ${issuer} made this change${effective}; earnrate's answers already use the new terms.${source}`
}

// One to-do line for earnrate's recent corrections to a held card, newest
// first: one is said in full, more are counted with a link to the card page.
export function holderFixesText(
  catalog: Catalog,
  cardId: string,
  name: string, // as the to-do list names the card
  fixes: DatedChange[],
): { text: string; url?: string } {
  const issuer = issuerOf(catalog, cardId)
  const [only] = fixes
  if (fixes.length === 1 && only !== undefined) {
    const url = only.change.source
    return {
      text: `Corrected for ${name}: ${sentence(only.change.summary ?? '')} earnrate had this wrong before ${shortDate(only.date)}; ${issuer} didn't change anything.${sourceText(url)}`,
      ...(url === undefined ? {} : { url }),
    }
  }
  const url = cardChangesUrl(cardId)
  return {
    text: `Answers for ${name} now use corrected terms (${String(fixes.length)} fixes). earnrate had them wrong; ${issuer} didn't change anything. See what changed: ${url}`,
    url,
  }
}

// One to-do line for earnrate's recent corrections across several held
// cards: none of them asks anything of the user, so they share a line.
export const holderFixesAcrossText = (names: string[]) =>
  `Answers for ${listed(names.length > 4 ? [...names.slice(0, 3), `${String(names.length - 3)} more of your cards`] : names)} now use corrected terms. earnrate had them wrong; the banks didn't change anything. To see what changed, ask about a card or open Recent changes on its earnrate.dev page.`

export type Freshness = {
  issuerChanges: number
  since: string // the first release
  latestRelease: string
  latestVersion: string
  // The oldest card's checked day (cardChecked): every card was checked on
  // its bank's pages then or later.
  checkedFrom: string
}

export function freshness(catalog: Catalog, releases: Release[]): Freshness {
  const checked = catalog.cards.map((c) => cardChecked(c, catalog).day).sort()
  const first = releases.at(-1)
  const latest = releases[0]
  if (!first || !latest) throw new Error('no data releases')
  return {
    issuerChanges: issuerChanges(releases).length,
    since: first.date,
    latestRelease: latest.date,
    latestVersion: latest.version,
    checkedFrom: checked[0] ?? '',
  }
}
