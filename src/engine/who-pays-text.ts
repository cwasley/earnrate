import type { Catalog } from '../schema/catalog.ts'
import { Network } from '../schema/common.ts'
import { membershipName } from './memberships.ts'
import { supportingQuote } from './quotes.ts'
import { pickName, ruleWhat } from './rule-text.ts'
import type { SettlementCondition } from './settled.ts'
import {
  CAP_ADJECTIVES,
  PAYMENT_PHRASES,
  brandOnlyHeadline,
  capitalize,
  categoryScope,
  codesAs,
  categoryPhrase,
  currencyName,
  dollarsAndCents,
  earnText,
  foreignFeeText,
  hostname,
  introPeriod,
  listed,
  lowerFirst,
  money,
  onlyNetworksText,
  pct,
  periodKeyWords,
  pointValuesText,
  returnFigure,
  shopperAssumptions,
  shortCardName,
  shortDate,
} from './text.ts'
import {
  bookedThroughAssumptions,
  linesCountSites,
  siteReminder,
  travelSiteOf,
} from './travel-sites.ts'
import type { MerchantResolution, RankedCard, Recommendation } from './types.ts'
import type { WhoPaysBill, WhoPaysResult, WhoPaysRow } from './who-pays.ts'

export type Role = 'guest' | 'saved'
type Bounds = WhoPaysResult['capBounds'][number]
type Figure = Pick<RankedCard, 'effectiveReturnPct' | 'earned'>
type AnswerRow = {
  owner: string
  product: string
  rule: string
  figure: string
  spoken: string
}

const sources: Record<MerchantResolution['source'], string> = {
  category: 'You chose the purchase category.',
  caller: 'You supplied the category for this place.',
  override: 'Matched the merchant using a store-specific rule.',
  seed: 'Matched the merchant in the earnrate catalog.',
  none: 'No merchant match. Only everyday rates are shown.',
  llm: 'The merchant category is an AI estimate.',
}

const NAME_LENGTH = 20
const DEFAULT_NAMES = { guest: 'Friend', saved: 'Partner' } as const

// A partner's or friend's name as typed, ready to show: one space between
// words, at most 20 characters and a typographic apostrophe. Null for none,
// and for "You", which already names this phone's side.
export function personName(raw: string | null | undefined): string | null {
  const spaced = (raw ?? '').replace(/[\p{Cc}\s]+/gu, ' ').trim()
  const characters =
    typeof Intl.Segmenter === 'function'
      ? Array.from(new Intl.Segmenter().segment(spaced), (s) => s.segment)
      : Array.from(spaced)
  const name = characters
    .slice(0, NAME_LENGTH)
    .join('')
    .trim()
    .replace(/'/g, '’')
  return name === '' || name.toLowerCase() === 'you' ? null : name
}

// "Sam’s cards", "Partner’s cards", "James’s cards".
export const whoseCards = (name: string) => `${name}’s cards`

// Who the other side is: the name given, or Friend or Partner.
export const otherName = (role: Role, name?: string | null) =>
  personName(name) ?? DEFAULT_NAMES[role]

function product(catalog: Catalog, id: string) {
  const card = catalog.cards.find((c) => c.id === id)
  return card ? (card.short_name ?? shortCardName(card.name)) : 'Card'
}

function figure({ earned, effectiveReturnPct: rate }: Figure) {
  if (earned !== null)
    return (earned < 0 ? 'Costs ' : '') + dollarsAndCents(Math.abs(earned))
  // Two decimals can hide a difference above the comparison tolerance.
  if (Number(rate.toFixed(2)) === Number(rate.toFixed(9)))
    return returnFigure(rate)
  return (
    (rate < 0 ? 'Costs ' : '') +
    Math.abs(rate).toFixed(9).replace(/0+$/, '') +
    '%'
  )
}

function cappedFigure(bounds: Bounds) {
  const { upper } = bounds
  if (!upper) return 'Depends on cap room'
  const shown = figure(upper)
  return shown.startsWith('Costs ')
    ? shown.replace('Costs ', 'Costs at least ')
    : `Up to ${shown}`
}

function conditionText(catalog: Catalog, c: SettlementCondition) {
  const card = catalog.cards.find((x) => x.id === c.cardId)
  const name = product(catalog, c.cardId)
  switch (c.kind) {
    case 'cap':
      return `Depends on how much of ${name}’s ${money(c.evidence.cap.amount)} ${CAP_ADJECTIVES[c.evidence.cap.period]} cap is left.`
    case 'amount':
      return 'cap' in c.evidence
        ? `Enter the amount to check whether ${name} reaches its cap.`
        : `Enter the amount. The rate can change at ${money(c.evidence.amount)}.`
    case 'activation':
      return `Check whether the ${name} bonus was activated${c.evidence.activateBy ? ` by ${shortDate(c.evidence.activateBy)}` : ''}.`
    case 'choice': {
      const { choiceId, option } = c.evidence
      const automatic = card?.choices.find(
        (choice) => choice.id === choiceId,
      )?.automatic
      const which = card
        ? ` for ${pickName(catalog, card, choiceId, option)}`
        : ''
      return `Check the ${name} ${automatic ? 'top spending category' : 'category selection'}${which}.`
    }
    case 'intro':
      return `Check whether ${name} is in its ${introPeriod(c.evidence.days)}.`
    case 'rotation':
      return `Check the ${name} bonus categories for ${periodKeyWords(c.evidence.period)}.`
    case 'valuation':
      return `The point value for ${currencyName(catalog, c.evidence.currency)} can change the comparison.`
    case 'payment':
      return `Paying ${PAYMENT_PHRASES[c.evidence.payment]} can change the rate on ${product(catalog, c.evidence.affectedCardId)}.`
    case 'channel':
      return 'Check whether the purchase is online or in store.'
    case 'coding':
      return `The purchase may count as ${categoryPhrase(catalog, c.evidence.category)} instead.`
    case 'booking': {
      if (c.evidence.assumed) return 'Confirm the type of booking.'
      const site =
        c.evidence.merchantId && travelSiteOf(catalog, c.evidence.merchantId)
      return site
        ? `Booking direct or through ${site.site} can change the rate.`
        : 'Check who will bill the booking.'
    }
    case 'foreign-fee':
      return `Confirm the foreign transaction fee on ${name}. This assumes ${pct(c.evidence.assumedFee)}.`
    case 'processor':
      return 'Check the payment processor’s fee.'
    case 'confidence':
      return c.evidence.source === 'none'
        ? 'Choose the kind of place to check for bonus rates.'
        : c.evidence.confidence === 'low' || c.evidence.source === 'caller'
          ? 'Confirm the purchase category.'
          : `Check the current terms for ${name}.`
    case 'unavailable':
      return 'Confirm which cards the merchant accepts for this purchase.'
    case 'enrollment':
      return `Check enrollment on ${name}.`
    case 'limit':
      return 'More purchase details are needed to compare these cards.'
  }
}

function capText(catalog: Catalog, bounds: Bounds) {
  const cards = listed(bounds.caps.map((c) => product(catalog, c.cardId)))
  const cap = bounds.caps.length > 1 ? 'caps' : 'cap'
  const lines = [
    `Check the ${cap} on ${cards}. Only spending under the cap earns the bonus.`,
  ]
  if (bounds.caps.some((c) => c.period === null))
    lines.push('Check the account anniversary to find the current cap period.')
  if (bounds.lower) {
    const { lower } = bounds
    const shown = figure(lower)
    const result = shown.startsWith('Costs ')
      ? lowerFirst(shown)
      : `earns ${shown}`
    lines.push(
      `Once the ${cap} ${cap === 'cap' ? 'is' : 'are'} used up, ${product(catalog, lower.cardId)} ${result}.`,
    )
  }
  if (bounds.mayChangePayer) lines.push('This could change who pays.')
  for (const c of bounds.conditions)
    lines.push(
      `If the cap is used up, ${lowerFirst(conditionText(catalog, c))}`,
    )
  return lines.join(' ')
}

function missing(row: WhoPaysRow, owner: string) {
  const rec = row.recommendation
  if (row.status === 'empty') return `${owner} — no cards selected.`
  if (row.status === 'invalid') return `${owner} — check the card list.`
  if (!rec) return 'Check the purchase details.'
  if (rec.noneSpendable) {
    const brands = rec.ranked.flatMap((r) =>
      r.brandOnly
        ? [`${shortCardName(r.cardName)} (${r.brandOnly.short})`]
        : [],
    )
    return `${owner} — no rewards to spend here. ${listed(brands)}.`
  }
  if (rec.categoryNote && !rec.excluded.length) return null
  return `${owner} — no eligible card to show.`
}

// Checkout labels can appear inside assumptions. Omit affected lines rather
// than guessing which occurrences of a short label are product names.
function assumptions(catalog: Catalog, rec: Recommendation) {
  const labels = [...rec.ranked, ...rec.excluded].flatMap((r) =>
    r.checkoutLabel ? [r.checkoutLabel] : [],
  )
  const publicLines = shopperAssumptions(rec.assumptions).filter(
    (line) => !labels.some((label) => line.includes(label)),
  )
  if (labels.length) {
    const { merchant } = rec
    if (merchant.source === 'category')
      publicLines.push(categoryScope(catalog, merchant.category))
    else if (merchant.merchantId && merchant.category !== 'other')
      publicLines.push(codesAs(catalog, merchant))
    const points = pointValuesText(catalog, rec.ranked)
    if (points) publicLines.push(points)
  }
  return publicLines
}

function protectionText(
  catalog: Catalog,
  note: Recommendation['protections'][number],
) {
  const first = note.cards[0]
  if (!first) return null
  const what =
    note.kind === 'cell_phone'
      ? 'cell phone protection'
      : `${note.coverage ? note.coverage + ' ' : ''}rental car coverage`
  const limit =
    first.max === null
      ? ''
      : `, up to ${money(first.max)}${note.kind === 'cell_phone' ? ' a claim' : ''}`
  const deductible =
    first.deductible === null
      ? ''
      : ` with a ${money(first.deductible)} deductible`
  // Only the sentences following the named card and trade are free of checkout labels.
  const terms = note.how ? note.text.slice(note.text.lastIndexOf(note.how)) : ''
  return `${product(catalog, first.cardId)} comes with ${what}${limit}${deductible}. ${terms}`.trim()
}

function headline(result: WhoPaysResult, other: string) {
  switch (result.outcome) {
    case 'local':
      return 'You pay'
    case 'other':
      return `${other} pays`
    case 'either':
      return 'Either of you'
    case 'undecided':
      if (result.capBounds.length) return 'Depends on the cap'
      if (result.personal?.mayChangePayer) return 'Depends on your cards'
      if (result.taxNet?.some(Boolean)) return 'Depends on IRS fees'
      if (result.rows.some((row) => !row.pick)) return 'No comparison yet'
      return 'No clear winner'
  }
}

export function whoPaysView(
  catalog: Catalog,
  bill: WhoPaysBill,
  result: WhoPaysResult,
  role: Role,
  name?: string | null,
) {
  const other = otherName(role, name)
  const title = headline(result, other)
  const fees = result.rows.some((r) => r.pick?.foreignFee)
  const difference =
    result.delta !== null &&
    result.delta > 0 &&
    bill.purchase.amount !== null &&
    (result.outcome === 'local' || result.outcome === 'other')
      ? `${dollarsAndCents(result.delta)} more ${fees ? 'after fees' : 'in rewards'}`
      : null
  const rows: AnswerRow[] = []
  const conditions = new Set<string>()
  const protections: string[] = []
  const lines = new Set<string>()
  const confidence = result.confidence
    ? `${capitalize(result.confidence)} confidence in the recommendation.`
    : `${capitalize(result.resolutionConfidence)} confidence in the category match.`
  if (result.rows[0].status !== 'invalid-bill') {
    lines.add(`Purchase on ${shortDate(bill.purchase.date)}.`)
    lines.add(sources[bill.merchant.source])
    if (bill.purchase.payment)
      conditions.add(`Pay ${PAYMENT_PHRASES[bill.purchase.payment]}.`)
  }
  const yourCards = result.personal?.showYourCards ? 'Your cards' : null
  if (yourCards)
    conditions.add(
      `A personal credit or bonus could change ${result.personal?.mayChangePayer ? 'who pays' : 'which card to use'}. Check Your cards.`,
    )
  for (const [index, row] of result.rows.entries()) {
    const { pick, recommendation: rec } = row
    const owner = row.owner === 'local' ? 'You' : other
    const owned = (text: string) => `${owner} — ${text}`
    if (!pick) {
      const reason = missing(row, owner)
      if (reason) conditions.add(reason)
    }
    if (!rec) continue
    const { merchant } = rec
    const bounds = result.capBounds.find((b) => b.owner === row.owner)
    const tax = result.taxNet?.[index]
    if (tax) {
      const label = pick?.checkoutLabel
      const note = label
        ? tax.note.replace(
            `, ${label} `,
            () => `, ${product(catalog, pick.cardId)} `,
          )
        : tax.note
      conditions.add(
        owned(bounds ? `This assumes full cap room. ${note}` : note),
      )
    } else if (rec.categoryNote) conditions.add(rec.categoryNote)
    if (
      merchant.accepts &&
      Network.options.some((n) => !merchant.accepts?.includes(n)) &&
      !result.rows.some((r) => r.recommendation?.excluded.length)
    )
      conditions.add(onlyNetworksText(merchant.accepts, merchant.channel) + '.')
    for (const ex of rec.excluded) {
      const reason = owned(`${product(catalog, ex.cardId)}. ${ex.reason}`)
      conditions.add(reason)
      lines.add(reason)
    }
    for (const line of assumptions(catalog, rec)) lines.add(owned(line))
    for (const protection of rec.protections) {
      const text = protectionText(catalog, protection)
      if (text) protections.push(owned(text))
    }
    for (const c of result.conditions) {
      if (c.owner !== row.owner) continue
      const line = conditionText(catalog, c)
      lines.add(owned(line))
      if (c.kind === 'confidence')
        lines.add(
          owned(`Card terms last checked ${shortDate(c.evidence.checked)}.`),
        )
      if (
        c.kind === 'cap' ||
        (c.kind === 'processor' && (tax || rec.categoryNote))
      )
        continue
      conditions.add(
        c.kind === 'confidence' ||
          c.kind === 'channel' ||
          c.kind === 'coding' ||
          c.kind === 'booking'
          ? line
          : owned(line),
      )
    }
    if (!pick) continue
    const card = catalog.cards.find((c) => c.id === pick.cardId)
    const name = product(catalog, pick.cardId)
    const rule = card?.rules.find((r) => r.id === pick.matchedRule)
    const what = rule ? ruleWhat(catalog, rule, card) : 'Base rate'
    const label =
      pick.through?.site ??
      capitalize(
        what.length > 64 ? categoryPhrase(catalog, merchant.category) : what,
      )
    const amount = tax
      ? tax.headline + (bounds ? ' with full cap room' : '')
      : (brandOnlyHeadline(pick.effectiveReturnPct, pick.brandOnly) ??
        (bounds ? cappedFigure(bounds) : figure(pick)))
    if (pick.brandOnly)
      conditions.add(
        owned(`Rewards are spendable only at ${pick.brandOnly.place}.`),
      )
    rows.push({
      owner,
      product: name,
      rule: label,
      figure: amount,
      spoken: `${owner}. ${name}. ${label}. ${amount}.`,
    })
    if (bounds) {
      const text = owned(capText(catalog, bounds))
      conditions.add(text)
      lines.add(text)
    }
    if (pick.foreignFee)
      conditions.add(
        owned(
          `${name}. ${foreignFeeText(card?.foreign_transaction_fee === null ? null : pick.foreignFee)}.`,
        ),
      )
    const personalMembership =
      row.owner === 'local' && rule?.requires?.membership
    if (personalMembership)
      conditions.add(owned('This rate depends on membership.'))
    else {
      const membership = rule?.requires?.membership ?? card?.requires_membership
      if (membership)
        conditions.add(
          owned(`Requires ${membershipName(catalog, membership)}.`),
        )
    }
    if (rule?.min_amount)
      conditions.add(owned(`Spend at least ${money(rule.min_amount)}.`))
    if (rule && rule.channel !== 'any')
      conditions.add(
        owned(rule.channel === 'online' ? 'Online only.' : 'In store only.'),
      )
    const site =
      merchant.merchantId && travelSiteOf(catalog, merchant.merchantId)
    if (pick.reminder) conditions.add(owned(pick.reminder))
    else if (site) conditions.add(siteReminder(site, null))
    else if (
      !merchant.bookedThrough &&
      (merchant.source === 'category' || pick.siteOption) &&
      linesCountSites(catalog, merchant.category)
    )
      conditions.add(owned('Booked direct.'))
    for (const line of bookedThroughAssumptions(catalog, merchant))
      conditions.add(line)
    // A membership rule's note and quote can identify a saved bank tier
    // and its qualifying balance. Keep that detail in the personal answer.
    const reasoning = personalMembership
      ? `${label}. Includes a membership bonus.`
      : pick.reasoning[0]
    if (reasoning) lines.add(owned(`${name}. ${reasoning}`))
    if (
      card &&
      !bounds &&
      (pick.capped ||
        personalMembership ||
        pick.rate !== (rule?.rate ?? card.base_rate))
    ) {
      const factors = []
      if (card.intro_rates.length) factors.push('any introductory rate')
      if (pick.capped) factors.push('the spending cap')
      const context = factors.length
        ? `Accounting for ${listed(factors)}, `
        : ''
      lines.add(
        owned(
          `${context}${name} earns ${earnText(catalog, pick.rate, pick.currency)} on this purchase.`,
        ),
      )
    }
    if (!personalMembership && rule?.unverified)
      lines.add(owned(rule.unverified))
    if (rule?.requires?.activation)
      lines.add(owned(`The ${name} bonus is activated.`))
    const quote =
      card &&
      supportingQuote(catalog, card, pick.matchedRule ?? 'base_rate', {
        merchantId: pick.through?.merchantId ?? merchant.merchantId,
        category: merchant.category,
      })
    if (quote && !personalMembership)
      lines.add(owned(`${name} (${hostname(quote.url)}) “${quote.quote}”`))
  }
  const spoken = [
    title + '.',
    difference && difference + '.',
    ...rows.map((r) => r.spoken),
    ...conditions,
    ...protections,
  ]
    .filter(Boolean)
    .join(' ')
  return {
    headline: title,
    difference,
    // Whose card the headline picks, for drawing it out; null without one.
    winner:
      result.outcome === 'local'
        ? 'You'
        : result.outcome === 'other'
          ? other
          : null,
    rows,
    conditions: [...conditions],
    protections,
    yourCards,
    spoken,
    disclosure: {
      title: 'How this is worked out',
      expanded: false,
      confidence,
      lines: [...lines],
    },
  }
}
