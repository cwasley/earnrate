import type { Card, Rule } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { noteHash } from '../schema/checks.ts'
import { cruiseProblems } from './cruise-integrity.ts'
import {
  autoPayProblems,
  purchaseTermsProblems,
  territoriesProblems,
} from './terms-integrity.ts'
import {
  findMerchant,
  resolveMerchant,
  resolveMerchantById,
} from '../merchants/resolve.ts'
import type { Merchant } from '../schema/merchant.ts'
import type { Release } from '../schema/changes.ts'
import { sideCreditId } from '../engine/account-terms.ts'
import {
  categoryMatches,
  evaluateCard,
  purchaseContext,
} from '../engine/evaluate.ts'
import { sameOffer, saysOutside } from '../engine/bonus.ts'
import { idealHolding } from '../engine/explore.ts'
import { NAMED_LISTS, namedKey, quoteNames } from '../engine/named.ts'
import { otherNames } from '../engine/other-names.ts'
import { isAnniversary } from '../engine/periods.ts'
import type { Channel } from '../engine/types.ts'
import { longDate, MONTH_NAMES, money } from '../engine/text.ts'
import {
  COUNTED_PERK_KINDS,
  perkLabel,
  perkPrice,
  SPECIAL_PERKS_MAX,
  type CardNames,
  type OfferDays,
} from '../schema/perks.ts'
import { WALLET_VERSION, type Wallet } from '../schema/wallet.ts'

function duplicates(ids: string[]): string[] {
  const seen = new Set<string>()
  const dupes = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) dupes.add(id)
    seen.add(id)
  }
  return [...dupes]
}

const normalizeName = (s: string) => s.trim().toLowerCase()

function merchantProblems(
  file: string,
  merchants: Merchant[],
  categories: Set<string>,
): string[] {
  const problems: string[] = []
  for (const id of duplicates(merchants.map((m) => m.id))) {
    problems.push(`${file}: duplicate merchant id '${id}'`)
  }
  const owner = new Map<string, string>()
  for (const m of merchants) {
    const cats = [
      m.category,
      m.in_store?.category,
      m.online?.category,
      ...(m.ambiguity?.may_code_as ?? []),
    ]
    for (const c of cats) {
      if (c !== undefined && !categories.has(c)) {
        problems.push(`${file} ${m.id}: unknown category '${c}'`)
      }
    }
    for (const name of [m.name, ...m.aliases, ...m.domains].map(
      normalizeName,
    )) {
      const other = owner.get(name)
      if (other !== undefined && other !== m.id) {
        problems.push(`${file}: '${name}' names both ${other} and ${m.id}`)
      }
      owner.set(name, m.id)
    }
  }
  return problems
}

// Overrides are searched before seed, and a known name followed by more words
// still matches it, so a name can be taken by another merchant without ever
// being listed twice.
function lookupProblems(catalog: Catalog): string[] {
  const problems: string[] = []
  const { seed, overrides } = catalog.merchants
  for (const m of [...overrides, ...seed]) {
    for (const key of [m.name, ...m.aliases, ...m.domains]) {
      const found = resolveMerchant(catalog, key, null).merchantId
      if (found !== m.id)
        problems.push(
          `merchant ${m.id}: '${key}' resolves to ${found ?? 'no merchant'}`,
        )
    }
  }
  for (const c of catalog.categories)
    for (const word of new Set([
      c.name,
      ...c.aliases,
      c.id.replace(/[._]/g, ' '),
    ])) {
      const found = resolveMerchant(catalog, word, null).merchantId
      if (found !== null)
        problems.push(`category ${c.id}: '${word}' resolves to ${found}`)
    }
  return problems
}

// Whether the engine pays a rule at a store, with the card set up at its
// best: every option picked, activated, any membership or payment it asks.
// Whether the rule pays at the store, set up at its best. `channels` are the
// ways the purchase is taken: null is how an answer takes it when the person
// doesn't say, as the store's page ranks it.
function rulePaysAt(
  catalog: Catalog,
  card: Card,
  rule: Rule,
  merchantId: string,
  channels: readonly (Channel | null)[] = ['in_store', 'online'],
): boolean {
  const date = rule.valid_from ?? rule.valid_to ?? '2026-01-01'
  const choice = card.choices.find((c) => c.id === rule.match.choice)
  const only = { ...card, rules: [rule] }
  const held = idealHolding(
    only,
    date,
    choice ? { [choice.id]: Object.keys(choice.options) } : {},
  )
  const wallet = {
    valuations: {},
    memberships: rule.requires?.membership ? [rule.requires.membership] : [],
    cards: [held],
  }
  return channels.some((channel) => {
    const m = resolveMerchantById(catalog, merchantId, channel)
    if (!m) return false
    const p = purchaseContext(catalog, wallet, m, m.category, {
      amount: rule.min_amount ?? null,
      date,
      country: rule.geography === 'foreign_only' ? 'ZZ' : 'US',
      payment: rule.requires?.payment ?? null,
    })
    return evaluateCard(only, held, p).best.rule?.id === rule.id
  })
}

function cardProblems(
  card: Card,
  catalog: Catalog,
  merchantIds: Set<string>,
): string[] {
  const where = `card ${card.id}`
  const problems: string[] = []
  const categories = new Set(catalog.categories.map((c) => c.id))
  const currencies = new Set(catalog.currencies.map((c) => c.id))
  const cardIds = new Set(catalog.cards.map((c) => c.id))
  const capIds = new Set(card.caps.map((c) => c.id))
  const choiceIds = new Set(card.choices.map((c) => c.id))

  const checkCategory = (c: string, context: string) => {
    if (!categories.has(c))
      problems.push(`${where} ${context}: unknown category '${c}'`)
  }
  const checkMerchant = (m: string, context: string) => {
    if (!merchantIds.has(m))
      problems.push(`${where} ${context}: unknown merchant '${m}'`)
  }

  if (!currencies.has(card.currency)) {
    problems.push(`${where}: unknown currency '${card.currency}'`)
  }
  if (
    card.offer_checked !== undefined &&
    card.offer_checked <= card.last_verified
  )
    problems.push(
      `${where}: offer_checked ${card.offer_checked} isn't after last_verified ${card.last_verified}, so it says nothing; remove it`,
    )
  for (const id of card.welcome_offer?.not_with ?? [])
    if (!cardIds.has(id))
      problems.push(`${where} welcome_offer.not_with: unknown card '${id}'`)
  for (const id of card.welcome_offer?.repeat?.also ?? [])
    if (!cardIds.has(id) || id === card.id)
      problems.push(
        `${where} welcome_offer.repeat.also: ${id === card.id ? 'lists the card itself' : `unknown card '${id}'`}`,
      )
  const wait = card.welcome_offer?.repeat?.after_months
  if (
    wait !== undefined &&
    !card.evidence.some(
      (e) => e.rule === 'repeat' && statesMonths(e.quote, wait),
    )
  )
    problems.push(
      `${where} welcome_offer.repeat: no evidence quote states ${String(wait)} months`,
    )
  const memberships = new Set(catalog.memberships.map((m) => m.id))
  for (const id of [
    ...(card.requires_membership === undefined
      ? []
      : [card.requires_membership]),
    ...card.rules.flatMap((r) => r.requires?.membership ?? []),
  ])
    if (!memberships.has(id))
      problems.push(
        `${where}: unknown membership '${id}' (data/memberships.yaml)`,
      )
  if (
    card.requires_membership !== undefined &&
    catalog.memberships.find((m) => m.id === card.requires_membership)
      ?.annual_fee === undefined
  )
    problems.push(
      `${where}: requires_membership '${card.requires_membership}' has no annual_fee`,
    )
  if (card.pools_into) {
    if (!currencies.has(card.pools_into.currency)) {
      problems.push(
        `${where} pools_into: unknown currency '${card.pools_into.currency}'`,
      )
    }
    for (const id of card.pools_into.when_wallet_has) {
      if (!cardIds.has(id))
        problems.push(`${where} pools_into: unknown card '${id}'`)
    }
  }
  for (const [kind, ids] of [
    ['rule', card.rules.map((r) => r.id)],
    ['cap', card.caps.map((c) => c.id)],
    ['choice', card.choices.map((c) => c.id)],
    ['milestone', card.milestones.map((m) => m.id)],
    ['intro rate', card.intro_rates.map((i) => i.id)],
    ['credit', card.credits.map((c) => c.id)],
    ['yearly points', card.yearly_points.map((y) => y.id)],
  ] as const) {
    for (const id of duplicates(ids))
      problems.push(`${where}: duplicate ${kind} id '${id}'`)
  }
  for (const y of card.yearly_points) {
    if (
      [
        ...card.rules,
        ...card.milestones,
        ...card.intro_rates,
        ...card.credits,
        ...card.free_nights,
      ].some((x) => x.id === y.id)
    )
      problems.push(`${where}: yearly points '${y.id}' has a rule's id`)
    // Nothing else checks the amount, so a quote states it: "10,000 bonus
    // miles", "10% of your total purchases".
    const amounts =
      y.points === undefined
        ? [`${String(y.percent)}%`]
        : [y.points.toLocaleString('en-US'), `${String(y.points / 1000)}k`]
    if (
      !card.evidence.some(
        (e) =>
          e.rule === y.id &&
          amounts.some((a) => e.quote.toLowerCase().includes(a)),
      )
    )
      problems.push(`${where} ${y.id}: no evidence quote states its amount`)
  }
  // Evidence names rules and milestones alike, so their ids can't overlap.
  for (const m of card.milestones)
    if (card.rules.some((r) => r.id === m.id))
      problems.push(`${where}: milestone '${m.id}' has a rule's id`)
  for (const intro of card.intro_rates) {
    if (
      card.rules.some((r) => r.id === intro.id) ||
      card.milestones.some((m) => m.id === intro.id)
    )
      problems.push(`${where}: intro rate '${intro.id}' has a rule's id`)
    for (const id of intro.rules ?? [])
      if (!card.rules.some((r) => r.id === id))
        problems.push(`${where} intro rate ${intro.id}: unknown rule '${id}'`)
  }
  for (const credit of card.credits) {
    if (
      card.rules.some((r) => r.id === credit.id) ||
      card.milestones.some((m) => m.id === credit.id) ||
      card.intro_rates.some((i) => i.id === credit.id)
    )
      problems.push(`${where}: credit '${credit.id}' has a rule's id`)
    if ((credit.match === undefined) === (credit.listed === undefined))
      problems.push(
        `${where} ${credit.id}: a credit has match or listed, not both`,
      )
    // A listed credit is never applied to a purchase, so nothing checks its
    // amount but the issuer's words: a quote states it.
    if (credit.listed) {
      const amount = new RegExp(`\\$${String(credit.amount)}(\\D|$)`)
      if (
        !card.evidence.some((e) => e.rule === credit.id && amount.test(e.quote))
      )
        problems.push(
          `${where} ${credit.id}: no evidence quote states its amount`,
        )
      if (credit.min_amount !== undefined)
        problems.push(
          `${where} ${credit.id}: min_amount on a credit no purchase uses`,
        )
      if (credit.subscription)
        problems.push(
          `${where} ${credit.id}: subscription on a credit no purchase uses`,
        )
    }
    for (const c of credit.match?.categories ?? [])
      checkCategory(c, `credit ${credit.id}`)
    for (const m of credit.match?.merchants ?? [])
      checkMerchant(m, `credit ${credit.id}`)
    // A month that pays differently is the issuer's word too: a quote names
    // the month and its amount, or the extra on top of the usual one.
    for (const [month, amount] of Object.entries(credit.month_amounts ?? {})) {
      const name = MONTH_NAMES[Number(month) - 1] ?? month
      if (credit.period !== 'month')
        problems.push(
          `${where} ${credit.id}: month_amounts on a ${credit.period} credit`,
        )
      if (amount === credit.amount)
        problems.push(
          `${where} ${credit.id}: ${name}'s amount is its usual one`,
        )
      const said = [amount, amount - credit.amount].map((n) => `$${String(n)}`)
      if (
        !card.evidence.some(
          (e) =>
            e.rule === credit.id &&
            e.quote.includes(name) &&
            said.some((d) => new RegExp(`\\${d}(\\D|$)`).test(e.quote)),
        )
      )
        problems.push(
          `${where} ${credit.id}: no evidence quote states ${name}'s amount`,
        )
    }
  }
  if (
    card.foreign_transaction_fee === null &&
    !card.todo.some((t) => /foreign transaction fee/i.test(t))
  )
    problems.push(
      `${where}: foreign_transaction_fee is null without a todo saying why`,
    )
  const ruleIds = new Set([
    'base_rate',
    ...(card.foreign_transaction_fee !== null
      ? ['foreign_transaction_fee']
      : []),
    ...(card.pools_into ? ['pools_into'] : []),
    ...(card.annual_fee !== undefined ? ['annual_fee'] : []),
    ...(card.first_year_fee !== undefined ? ['first_year_fee'] : []),
    ...(card.welcome_offer ? ['welcome_offer'] : []),
    ...(card.welcome_offer?.not_with ? ['not_with'] : []),
    ...(card.welcome_offer?.repeat ? ['repeat'] : []),
    ...(card.requires_membership ? ['requires_membership'] : []),
    ...card.rules.map((r) => r.id),
    ...card.milestones.map((m) => m.id),
    ...card.intro_rates.map((i) => i.id),
    ...card.credits.map((c) => c.id),
    ...card.free_nights.map((n) => n.id),
    ...card.yearly_points.map((y) => y.id),
    ...card.rules.flatMap((r) =>
      NAMED_LISTS.filter((list) => r.named?.[list]).map((list) =>
        namedKey(r.id, list),
      ),
    ),
  ])
  // A free night is valued at its cap, so a quote has to state it ("50,000
  // points", "up to 85K points"). One with no cap still needs its own quote.
  for (const night of card.free_nights) {
    if (night.points === undefined) continue
    const caps = [
      night.points.toLocaleString('en-US'),
      `${String(night.points / 1000)}k`,
    ]
    if (
      !card.evidence.some(
        (e) =>
          e.rule === night.id &&
          caps.some((c) => e.quote.toLowerCase().includes(c)),
      )
    )
      problems.push(`${where} ${night.id}: no evidence quote states its cap`)
  }
  // An end or start date has to come from the issuer, so a quote names its
  // year ("through 12/31/2027", "Starting in 2027").
  for (const [id, date] of [
    ...card.credits.map((c) => [c.id, c.valid_to] as const),
    ...card.milestones.map((m) => [m.id, m.valid_from] as const),
    ...card.rules.map((r) => [r.id, r.activate_from] as const),
  ]) {
    if (date === undefined) continue
    const year = date.slice(0, 4)
    const named = new RegExp(
      `(^|\\D)(${year}|\\d{1,2}/\\d{1,2}/${year.slice(2)})(\\D|$)`,
    )
    if (!card.evidence.some((e) => e.rule === id && named.test(e.quote)))
      problems.push(`${where} ${id}: no evidence quote names its date's year`)
  }
  const sourcePages = new Set(card.source_urls.map((u) => u.split('#')[0]))
  const backed = new Set(card.evidence.map((e) => e.rule))
  for (const e of card.evidence) {
    // Optional: an issuer often takes a card down without saying when.
    if (e.rule === 'applications_closed' && card.applications_closed) {
      if (!e.quote.includes(longDate(card.applications_closed)))
        problems.push(
          `${where} evidence for ${e.rule}: the quote doesn't give the day`,
        )
    } else if (!ruleIds.has(e.rule))
      problems.push(`${where} evidence: unknown rule '${e.rule}'`)
    if (!sourcePages.has(e.url.split('#')[0]))
      problems.push(
        `${where} evidence for ${e.rule}: ${e.url} isn't in source_urls`,
      )
    const words = e.quote.trim().split(/\s+/).length
    if (words < 3 || words > 20)
      problems.push(
        `${where} evidence for ${e.rule}: quote should be 3-20 words, not ${String(words)}`,
      )
  }
  for (const id of ruleIds) {
    if (!backed.has(id)) problems.push(`${where}: no evidence for ${id}`)
  }
  for (const choice of card.choices) {
    const options = Object.entries(choice.options)
    if (choice.pick > options.length) {
      problems.push(
        `${where} choice ${choice.id}: pick ${String(choice.pick)} but only ${String(options.length)} options`,
      )
    }
    for (const named of Object.keys(choice.names ?? {}))
      if (!(named in choice.options))
        problems.push(
          `${where} choice ${choice.id}: names '${named}', which is not an option`,
        )
    const choiceNotes = card.rules
      .filter((r) => r.match.choice === choice.id)
      .map((r) => r.note ?? '')
    for (const [option, note] of Object.entries(choice.notes ?? {})) {
      if (!(option in choice.options))
        problems.push(
          `${where} choice ${choice.id}: notes '${option}', which is not an option`,
        )
      if (!choiceNotes.some((n) => n.includes(note)))
        problems.push(
          `${where} choice ${choice.id}: the note for '${option}' isn't in the note of a rule paying on the choice`,
        )
    }
    for (const d of choice.default ?? []) {
      if (!(d in choice.options))
        problems.push(
          `${where} choice ${choice.id}: default '${d}' is not an option`,
        )
    }
    for (const [option, covered] of options) {
      for (const c of [
        ...covered.categories,
        ...(covered.online?.exclude ?? []),
      ])
        checkCategory(c, `choice ${choice.id}.${option}`)
      for (const m of covered.merchants)
        checkMerchant(m, `choice ${choice.id}.${option}`)
    }
  }
  for (const rule of card.rules) {
    const context = `rule ${rule.id}`
    for (const c of [
      ...(rule.match.categories ?? []),
      ...(rule.exclude?.categories ?? []),
    ]) {
      checkCategory(c, context)
    }
    for (const m of [
      ...(rule.match.merchants ?? []),
      ...(rule.exclude?.merchants ?? []),
    ]) {
      checkMerchant(m, context)
    }
    if (rule.match.choice !== undefined && !choiceIds.has(rule.match.choice)) {
      problems.push(
        `${where} ${context}: unknown choice '${rule.match.choice}'`,
      )
    }
    if (typeof rule.cap === 'string' && !capIds.has(rule.cap)) {
      problems.push(`${where} ${context}: unknown cap '${rule.cap}'`)
    }
    for (const list of NAMED_LISTS)
      for (const id of rule.named?.[list] ?? []) {
        const merchant = findMerchant(catalog, id)
        if (!merchant) {
          checkMerchant(id, `${context} named.${list}`)
          continue
        }
        const key = namedKey(rule.id, list)
        const quotes = card.evidence.filter((e) => e.rule === key)
        if (
          quotes.length > 0 &&
          !quotes.some((e) => quoteNames(e.quote, merchant))
        )
          problems.push(
            `${where} ${context}: no ${key} quote names ${merchant.name}`,
          )
        if (rulePaysAt(catalog, card, rule, id) !== (list === 'earning'))
          problems.push(
            `${where} ${context}: the issuer names ${merchant.name} as ${list === 'earning' ? 'earning' : 'not earning'} it, but earnrate's data ${list === 'earning' ? "doesn't pay it there" : 'pays it there'}`,
          )
        else if (
          list === 'earning' &&
          !rulePaysAt(catalog, card, rule, id, [null])
        )
          problems.push(
            `${where} ${context}: the issuer names ${merchant.name} as earning it, but an answer that isn't told how it's bought doesn't pay it there, so its page would quote a rate it never shows`,
          )
      }
    const picks = Object.entries(rule.named?.picks ?? {})
    const choice = card.choices.find((c) => c.id === rule.match.choice)
    if (picks.length > 0 && !choice)
      problems.push(
        `${where} ${context}: named.picks needs a rule paid on a pick`,
      )
    for (const [id, option] of picks) {
      if (!rule.named?.not_earning?.includes(id))
        problems.push(
          `${where} ${context}: named.picks names ${id}, which isn't in not_earning`,
        )
      if (choice && !(option in choice.options))
        problems.push(
          `${where} ${context}: named.picks.${id}: '${option}' is not an option of ${choice.id}`,
        )
    }
    if (choice)
      for (const id of rule.named?.not_earning ?? [])
        if (rule.named?.picks?.[id] === undefined)
          problems.push(
            `${where} ${context}: named.picks needs the pick ${id} is left out of`,
          )
  }
  for (const cap of card.caps.filter((c) => c.rotating)) {
    const rules = card.rules.filter((r) => r.cap === cap.id)
    if (rules.length === 0) {
      problems.push(`${where} cap ${cap.id}: rotating, but no rule uses it`)
    }
    for (const r of rules) {
      if (r.valid_from === undefined || r.valid_to === undefined) {
        problems.push(
          `${where} rule ${r.id}: rules on rotating cap '${cap.id}' need valid_from and valid_to`,
        )
      }
    }
    if (cap.period === 'cardmember_year') {
      problems.push(
        `${where} cap ${cap.id}: a rotating cap can't use cardmember years`,
      )
    }
  }
  return problems
}

// A quote outside a card file: its card exists, and it's 3-20 words from
// one of that card's source_urls, so the source check reads it.
function quoteProblems(
  catalog: Catalog,
  where: string,
  cardId: string,
  quotes: { url: string; quote: string }[],
): string[] {
  const card = catalog.cards.find((c) => c.id === cardId)
  if (!card) return [`${where}: card '${cardId}' is not in the catalog`]
  const problems: string[] = []
  const pages = new Set(card.source_urls.map((u) => u.split('#')[0]))
  for (const e of quotes) {
    if (!pages.has(e.url.split('#')[0]))
      problems.push(`${where}: ${e.url} isn't in ${cardId}'s source_urls`)
    problems.push(...quoteLengthProblems(where, [e]))
  }
  return problems
}

function quoteLengthProblems(
  where: string,
  quotes: { quote: string }[],
): string[] {
  return quotes.flatMap((e) => {
    const words = e.quote.trim().split(/\s+/).length
    return words < 3 || words > 20
      ? [`${where}: quote should be 3-20 words, not ${String(words)}`]
      : []
  })
}

// The part of a country a rental coverage can leave out that has no
// two-letter code of its own (`not_in_part`).
const PARTS_WITHOUT_CODES: Record<string, string> = { GB: 'Northern Ireland' }

// data/protections.yaml: each card listed once per protection, its quotes
// from its own pages, and every term it records stated in one of them: the
// dollar amounts, the claim count, primary or secondary, and what the
// benefit needs (the phone bill paid with the card; the rental company's
// waiver declined), and where it holds (the U.S. only, worldwide, or a
// country or part of one left out).
function protectionsProblems(catalog: Catalog): string[] {
  const protections = catalog.protections
  if (!protections) return []
  const countryNames = new Intl.DisplayNames(['en'], { type: 'region' })
  const problems: string[] = []
  const dollars = (n: number) =>
    new RegExp(`\\$${n.toLocaleString('en-US')}(?!,?\\d)`)
  const check = (
    kind: string,
    entries: {
      card: string
      max?: number | undefined
      deductible?: number | undefined
      claims?: number | undefined
      coverage?: string | undefined
      geography?: string | undefined
      not_in?: string[] | undefined
      not_in_part?: string[] | undefined
      note?: string | undefined
      note_geography?: string | undefined
      evidence: { url: string; quote: string }[]
    }[],
    needs: [RegExp, string][],
  ) => {
    const seen = new Set<string>()
    for (const p of entries) {
      const where = `protections ${kind} ${p.card}`
      if (seen.has(p.card)) problems.push(`${where}: listed twice`)
      seen.add(p.card)
      problems.push(...quoteProblems(catalog, where, p.card, p.evidence))
      const said = (re: RegExp) => p.evidence.some((e) => re.test(e.quote))
      if (p.max !== undefined && !said(dollars(p.max)))
        problems.push(`${where}: no quote states the $${String(p.max)} maximum`)
      if (p.deductible !== undefined && !said(dollars(p.deductible)))
        problems.push(
          `${where}: no quote states the $${String(p.deductible)} deductible`,
        )
      const count = p.claims
      if (
        count !== undefined &&
        !said(
          new RegExp(
            `\\b(${String(count)}|${NUMBER_WORDS[count] ?? String(count)})\\b[^.]*claims`,
            'i',
          ),
        )
      )
        problems.push(`${where}: no quote states ${String(count)} claims`)
      if (p.coverage !== undefined && !said(new RegExp(p.coverage, 'i')))
        problems.push(`${where}: no quote says it's ${p.coverage}`)
      if (p.geography === 'us_only' && !said(/\b(U\.S\.|United States)/))
        problems.push(`${where}: no quote says it's for the U.S.`)
      if (p.geography === 'worldwide') {
        if (!said(/\bworldwide\b(?! except)/i))
          problems.push(`${where}: no quote says it's worldwide`)
        if (p.not_in !== undefined || p.not_in_part !== undefined)
          problems.push(`${where}: worldwide, but it leaves places out`)
      }
      if (p.note_geography === 'us_only') {
        if (p.note === undefined)
          problems.push(`${where}: note_geography without a note`)
        if (!said(/\b(U\.S\.|United States)/))
          problems.push(`${where}: no quote says the note is for the U.S.`)
      }
      for (const code of p.not_in ?? []) {
        const name = countryNames.of(code) ?? code
        if (!said(new RegExp(`\\b${name}\\b`)))
          problems.push(`${where}: no quote names ${name}`)
      }
      for (const code of p.not_in_part ?? []) {
        const part = PARTS_WITHOUT_CODES[code]
        if (part === undefined)
          problems.push(`${where}: no part of ${code} is known`)
        else if (!said(new RegExp(`\\b${part}\\b`)))
          problems.push(`${where}: no quote names ${part}`)
      }
      for (const [re, what] of needs)
        if (!said(re)) problems.push(`${where}: no quote says ${what}`)
    }
  }
  check('cell_phone', protections.cell_phone, [
    [/\bbill/i, 'to pay the phone bill with the card'],
  ])
  check('car_rental', protections.car_rental, [
    [/\bdeclin/i, "to decline the rental company's waiver"],
  ])
  return problems
}

const PREPAID = /\bprepa(id|y)\b/i

// data/travel-sites.yaml: each site booking listed once, every `kind:
// booking` merchant among them, `books` only kinds of travel, a prepaid one
// quoted saying so, and a card rule on a listed site whose note or quotes say
// "prepaid" pays on at least one booking marked prepaid.
function travelSitesProblems(
  catalog: Catalog,
  merchants: ReadonlyMap<string, Merchant>,
): string[] {
  const sites = catalog.travelSites
  if (!sites) return []
  const problems: string[] = []
  const categories = new Set(catalog.categories.map((c) => c.id))
  const listed = new Map<string, (typeof sites)[number]>()
  for (const s of sites) {
    const where = `travel site ${s.merchant}`
    if (listed.has(s.merchant)) problems.push(`${where}: listed twice`)
    listed.set(s.merchant, s)
    if (!merchants.has(s.merchant))
      problems.push(`${where}: '${s.merchant}' is not a merchant`)
    for (const id of s.books)
      if (!categories.has(id) || !categoryMatches('travel', id))
        problems.push(`${where}: books '${id}', which isn't a kind of travel`)
    for (const e of s.evidence)
      problems.push(...quoteProblems(catalog, where, e.card, [e]))
    if (s.prepaid && !s.evidence.some((e) => PREPAID.test(e.quote)))
      problems.push(`${where}: no quote says it's prepaid`)
  }
  for (const m of merchants.values())
    if (m.kind === 'booking' && !listed.has(m.id))
      problems.push(
        `merchant ${m.id}: a travel site booking missing from travel-sites.yaml`,
      )
  for (const card of catalog.cards)
    for (const rule of card.rules) {
      const named = (rule.match.merchants ?? []).flatMap(
        (id) => listed.get(id) ?? [],
      )
      if (named.length === 0) continue
      const says = [
        rule.note ?? '',
        ...card.evidence.filter((e) => e.rule === rule.id).map((e) => e.quote),
      ].some((t) => PREPAID.test(t))
      if (says && !named.some((s) => s.prepaid))
        problems.push(
          `card ${card.id} rule ${rule.id}: says prepaid, but no travel site it names is marked prepaid`,
        )
    }
  return problems
}

// "$99/year", "$99 a year": what a membership costs once its trial ends.
const PRICE_A_YEAR = /\$\d+(?:\.\d{2})?\s*(?:\/\s*|a |per )year\b/i
// "complimentary Instacart+ membership ... for three (3) months".
const FREE_FOR_MONTHS =
  /\bcomplimentary\b.*\bfor (?:\d+|[a-z]+(?: \(\d+\))?) months\b/i

// A U.S.-only credit's quote names the country.
const INCLUDES_TERRITORIES =
  /\b(?:including|(?:U\.?S\.?|United States)\s+and)\s+(?:the\s+)?(?:(?:U\.?S\.?|United States|its)\s+)?territor(?:y|ies)\b/i
const US_ONLY = /\bU\.S\.?|\bUnited States\b/
// A quote makes buying online the condition ("booked directly on avis.com")
// and names no other way to buy ("booked online or by phone").
const ONLINE_ONLY =
  /\b(?:booked|purchased|bought|made|paid)\s+(?:directly\s+)?(?:online|(?:on|at|through|via)\s+[\w-]+\.com)\b/i
const OTHER_CHANNEL =
  /\b(?:phone|call|in[- ](?:person|store)|at the counter|by mail)\b|\bonline or\b|\bor online\b/i

// The part a credit covers "will not earn points", in the issuer's words.
const EARNS_NOTHING =
  /\b(?:will not|won[’']t|do(?:es)? not|don[’']t|doesn[’']t|not be) earn(?:ed)?\b/i

// "May not" leaves it unsure, so it's no term.
const MAY_NOT = /\bmay not\b|\bmight not\b/i

// data/perks.yaml's `purchase_words`: each category, store, card, rule and
// credit it names exists, and no word for a gift card is a store's own name.
function purchaseWordProblems(
  catalog: Catalog,
  merchantIds: ReadonlySet<string>,
  evidence: (
    where: string,
    cardId: string,
    quotes: { url: string; quote: string }[],
  ) => void,
): string[] {
  const words = catalog.perks?.purchase_words
  if (!words) return []
  const problems: string[] = []
  const stores = (where: string, ids: string[]) => {
    for (const m of ids)
      if (!merchantIds.has(m))
        problems.push(`${where}: unknown merchant '${m}'`)
  }
  for (const w of words.gift_cards.words)
    if (resolveMerchant(catalog, w, null).merchantId !== null)
      problems.push(`perks purchase_words: '${w}' is a store's name`)
  for (const c of words.sold_in.flatMap((s) => [...s.things, ...s.stores]))
    if (!catalog.categories.some((k) => k.id === c))
      problems.push(`perks purchase_words sold_in: unknown category '${c}'`)
  const extra = words.extra_words
  if (extra) {
    const { kinds, goods_stores, counters, located } = extra
    for (const c of [
      ...goods_stores,
      ...counters,
      ...located,
      ...kinds.flatMap((k) => k.stores ?? []),
    ])
      if (!catalog.categories.some((k) => k.id === c))
        problems.push(
          `perks purchase_words extra_words: unknown category '${c}'`,
        )
    stores('perks purchase_words extra_words', extra.sellers)
    // Each word means one thing after a store's name.
    const once = new Set<string>()
    for (const w of [
      ...kinds.flatMap((k) => k.words),
      ...extra.plain,
      ...extra.departments,
      ...extra.goods,
      ...extra.cities,
    ]) {
      if (once.has(w))
        problems.push(`perks purchase_words: '${w}' listed twice after a store`)
      once.add(w)
    }
  }
  const seen = new Set<string>()
  for (const t of words.gift_cards.terms) {
    const key = [t.card, t.rule, t.credit, t.stores?.join()]
      .filter(Boolean)
      .join(' ')
    const where = `perks purchase_words gift cards ${key}`
    if (seen.has(key)) problems.push(`${where}: listed twice`)
    seen.add(key)
    evidence(where, t.card, t.evidence)
    stores(where, t.stores ?? [])
    const card = catalog.cards.find((c) => c.id === t.card)
    if (card && t.rule && !card.rules.some((r) => r.id === t.rule))
      problems.push(`${where}: ${t.card} has no rule '${t.rule}'`)
    if (card && t.credit && !card.credits.some((c) => c.id === t.credit))
      problems.push(`${where}: ${t.card} has no credit '${t.credit}'`)
    if (t.evidence.some((e) => MAY_NOT.test(e.quote)))
      problems.push(`${where}: a "may not" quote doesn't settle it`)
  }
  for (const i of words.inside) {
    const where = `perks purchase_words inside ${i.card}`
    evidence(where, i.card, i.evidence)
    stores(where, [i.store, i.at])
  }
  return problems
}

// data/perks.yaml: every card, credit and store it names exists, a
// checkout credit is matched (never listed), and each quote is 3-20 words
// from one of its card's source_urls, so the source check reads it.
function perksProblems(
  catalog: Catalog,
  merchantIds: ReadonlySet<string>,
): string[] {
  const perks = catalog.perks
  if (!perks) return []
  const problems: string[] = []
  const evidence = (
    where: string,
    cardId: string,
    quotes: { url: string; quote: string }[],
  ) => problems.push(...quoteProblems(catalog, where, cardId, quotes))
  const seen = new Set<string>()
  for (const c of perks.checkout) {
    const where = `perks checkout ${c.card} ${c.credit}`
    if (seen.has(`${c.card} ${c.credit}`))
      problems.push(`${where}: listed twice`)
    seen.add(`${c.card} ${c.credit}`)
    evidence(where, c.card, c.evidence)
    const card = catalog.cards.find((x) => x.id === c.card)
    const credit = card?.credits.find((x) => x.id === c.credit)
    if (card && !credit)
      problems.push(`${where}: ${c.card} has no credit '${c.credit}'`)
    else if (credit && credit.match === undefined)
      problems.push(`${where}: a listed credit can't be taken off at checkout`)
    if (card && c.any_card !== undefined && c.any_card !== card.network)
      problems.push(`${where}: any_card isn't the card's own network`)
  }
  for (const perk of perks.perks) {
    for (const m of perk.at)
      if (!merchantIds.has(m))
        problems.push(`perk ${perk.id}: '${m}' is not a merchant`)
    const cards = new Set<string>()
    for (const c of perk.cards) {
      const where = `perk ${perk.id} ${c.card}`
      if (cards.has(c.card)) problems.push(`${where}: listed twice`)
      cards.add(c.card)
      evidence(where, c.card, c.evidence)
      if (c.until !== undefined && c.until < c.activate_by)
        problems.push(`${where}: until is before activate_by`)
    }
  }
  const activated = new Set<string>()
  for (const a of perks.activate) {
    const where = `perks activate ${a.card}`
    const card = catalog.cards.find((x) => x.id === a.card)
    if (!card) {
      problems.push(`${where}: card '${a.card}' is not in the catalog`)
      continue
    }
    for (const id of a.credits) {
      const credit = card.credits.find((x) => x.id === id)
      if (!credit) problems.push(`${where}: ${a.card} has no credit '${id}'`)
      else if (credit.enroll !== true)
        problems.push(`${where}: '${id}' needs no setting up`)
      if (activated.has(`${a.card} ${id}`))
        problems.push(`${where}: '${id}' listed twice`)
      const quotes = card.evidence
        .filter((e) => e.rule === id)
        .map((e) => e.quote)
      if (a.verb === 'opt in' && !quotes.some((q) => /\bopt[- ]in\b/i.test(q)))
        problems.push(`${where}: no quote for '${id}' says to opt in`)
      if (a.each === 'year' && !quotes.some((q) => /\byear(ly)?\b/i.test(q)))
        problems.push(`${where}: no quote for '${id}' says it's each year`)
      if (
        a.paid_after_trial === true &&
        !quotes.some((q) => PRICE_A_YEAR.test(q))
      )
        problems.push(
          `${where}: no quote for '${id}' gives the membership's yearly price`,
        )
      if (
        a.with !== undefined &&
        a.paid_after_trial !== true &&
        quotes.some((q) => FREE_FOR_MONTHS.test(q))
      )
        problems.push(
          `${where}: a quote for '${id}' gives ${a.with} free only for some months: mark it paid_after_trial`,
        )
      activated.add(`${a.card} ${id}`)
    }
    if (a.paid_after_trial === true && a.with === undefined)
      problems.push(`${where}: paid_after_trial needs the membership (with)`)
    const perk = perks.perks.find((p) => p.name === a.with)
    if (perk && !perk.cards.some((c) => c.card === a.card))
      problems.push(`${where}: ${a.card} doesn't include ${perk.name}`)
  }
  for (const c of perks.choose_ahead ?? []) {
    const where = `perks choose_ahead ${c.card}`
    const card = catalog.cards.find((x) => x.id === c.card)
    if (!card) {
      problems.push(`${where}: card '${c.card}' is not in the catalog`)
      continue
    }
    evidence(where, c.card, c.evidence)
    if (
      !card.choices.some(
        (x) => x.period === 'quarter' && !x.automatic && !x.default,
      )
    )
      problems.push(`${where}: no quarterly pick made at the issuer`)
    const quarters = new Set(c.windows.map((w) => w.quarter))
    if (quarters.size !== 4) problems.push(`${where}: a quarter twice`)
    const quotes = c.evidence.map((e) => e.quote).join(' ')
    const said = (mmdd: string) => {
      const day = new Date(`2025-${mmdd}T00:00:00Z`).toLocaleDateString(
        'en-US',
        { month: 'long', day: 'numeric', timeZone: 'UTC' },
      )
      return quotes.includes(day)
    }
    for (const w of c.windows) {
      for (const day of [w.from, w.by])
        if (!said(day))
          problems.push(
            `${where}: no quote names Q${String(w.quarter)}'s ${day}`,
          )
      // The engine dates a window in the quarter before its own.
      const before = ((w.quarter + 2) % 4) * 3
      const inBefore = (mmdd: string) => {
        const month = Number(mmdd.slice(0, 2))
        return month > before && month <= before + 3
      }
      if (!inBefore(w.from) || !inBefore(w.by) || w.from > w.by)
        problems.push(
          `${where}: Q${String(w.quarter)}'s window isn't in the quarter before it`,
        )
    }
    const words = ['one', 'two', 'three', 'four', 'five', 'six', 'seven']
    const n = c.late_business_days
    const days = new RegExp(
      `\\b(${String(n)}|${words[n - 1] ?? String(n)}) business days?\\b`,
    )
    if (!days.test(quotes))
      problems.push(`${where}: no quote gives the ${String(n)} business days`)
  }
  for (const c of perks.activation_not_backdated ?? []) {
    const where = `perks activation_not_backdated ${c.card}`
    const card = catalog.cards.find((x) => x.id === c.card)
    if (!card) {
      problems.push(`${where}: card '${c.card}' is not in the catalog`)
      continue
    }
    evidence(where, c.card, c.evidence)
    if (!card.rules.some((r) => r.requires?.activation === true))
      problems.push(`${where}: no rule needs activating`)
    if (!c.evidence.some((e) => /\bactivat/i.test(e.quote)))
      problems.push(`${where}: no quote is about activating`)
  }
  for (const c of perks.change_months ?? []) {
    const where = `perks change_months ${c.card} ${c.choice}`
    const card = catalog.cards.find((x) => x.id === c.card)
    if (!card) {
      problems.push(`${where}: card '${c.card}' is not in the catalog`)
      continue
    }
    evidence(where, c.card, c.evidence)
    const choice = card.choices.find((x) => x.id === c.choice)
    if (!choice)
      problems.push(`${where}: ${c.card} has no choice '${c.choice}'`)
    else if (choice.period !== 'until_changed')
      problems.push(`${where}: only a pick kept until changed has months`)
    for (const m of c.months) {
      const month = new Date(Date.UTC(2025, m - 1, 1)).toLocaleDateString(
        'en-US',
        { month: 'long', timeZone: 'UTC' },
      )
      if (!c.evidence.some((e) => e.quote.includes(month)))
        problems.push(`${where}: no quote names ${month}`)
    }
  }
  const brandOnly = new Set<string>()
  for (const b of perks.brand_only ?? []) {
    const where = `perks brand_only ${b.currency}`
    if (brandOnly.has(b.currency)) problems.push(`${where}: listed twice`)
    brandOnly.add(b.currency)
    if (b.currency === 'cash') {
      problems.push(`${where}: cash back is spendable anywhere`)
      continue
    }
    if (!catalog.currencies.some((c) => c.id === b.currency))
      problems.push(`${where}: '${b.currency}' is not a currency`)
    for (const m of b.at)
      if (!merchantIds.has(m))
        problems.push(`${where}: '${m}' is not a merchant`)
    for (const e of b.evidence) evidence(where, e.card, [e])
    for (const card of catalog.cards)
      if (
        card.currency === b.currency &&
        !b.evidence.some((e) => e.card === card.id)
      )
        problems.push(`${where}: no quote from ${card.id}, which earns it`)
    for (const e of b.evidence) {
      const card = catalog.cards.find((c) => c.id === e.card)
      if (card && card.currency !== b.currency)
        problems.push(`${where}: ${e.card} doesn't earn ${b.currency}`)
    }
  }
  const usOnly = new Set<string>()
  for (const u of perks.us_only_credits ?? []) {
    const where = `perks us_only_credits ${u.card} ${u.credit}`
    if (usOnly.has(`${u.card} ${u.credit}`))
      problems.push(`${where}: listed twice`)
    usOnly.add(`${u.card} ${u.credit}`)
    evidence(where, u.card, u.evidence)
    const card = catalog.cards.find((x) => x.id === u.card)
    const credit = card?.credits.find((x) => x.id === u.credit)
    if (card && !credit)
      problems.push(`${where}: ${u.card} has no credit '${u.credit}'`)
    else if (credit && credit.match === undefined)
      problems.push(`${where}: a listed credit covers no purchase`)
    if (u.evidence.some((e) => INCLUDES_TERRITORIES.test(e.quote)))
      problems.push(`${where}: a quote includes territories`)
    if (!u.evidence.some((e) => US_ONLY.test(e.quote)))
      problems.push(`${where}: no quote names the U.S.`)
  }
  const onlineOnly = new Set<string>()
  for (const o of perks.online_only_credits ?? []) {
    const where = `perks online_only_credits ${o.card} ${o.credit}`
    if (onlineOnly.has(`${o.card} ${o.credit}`))
      problems.push(`${where}: listed twice`)
    onlineOnly.add(`${o.card} ${o.credit}`)
    evidence(where, o.card, o.evidence)
    const card = catalog.cards.find((x) => x.id === o.card)
    const credit = card?.credits.find((x) => x.id === o.credit)
    if (card && !credit)
      problems.push(`${where}: ${o.card} has no credit '${o.credit}'`)
    else if (credit && credit.match === undefined)
      problems.push(`${where}: a listed credit covers no purchase`)
    if (
      !o.evidence.some(
        (e) => ONLINE_ONLY.test(e.quote) && !OTHER_CHANNEL.test(e.quote),
      )
    )
      problems.push(`${where}: no quote says it's bought online`)
  }
  const unrewarded = new Set<string>()
  for (const u of perks.unrewarded_credits ?? []) {
    const where = `perks unrewarded_credits ${u.card} ${u.credit}`
    if (unrewarded.has(`${u.card} ${u.credit}`))
      problems.push(`${where}: listed twice`)
    unrewarded.add(`${u.card} ${u.credit}`)
    evidence(where, u.card, u.evidence)
    const card = catalog.cards.find((x) => x.id === u.card)
    const credit = card?.credits.find((x) => x.id === u.credit)
    if (card && !credit)
      problems.push(`${where}: ${u.card} has no credit '${u.credit}'`)
    else if (credit && credit.match === undefined)
      problems.push(`${where}: a listed credit covers no purchase`)
    if (seen.has(`${u.card} ${u.credit}`))
      problems.push(`${where}: already taken off at checkout`)
    if (!u.evidence.some((e) => EARNS_NOTHING.test(e.quote)))
      problems.push(`${where}: no quote says the part it covers earns nothing`)
  }
  for (const list of ['plain_rule_notes', 'payment_rule_notes'] as const) {
    const listed = new Set<string>()
    for (const n of perks[list] ?? []) {
      const key = `${n.card} ${n.rule}`
      const where = `perks ${list} ${key}`
      if (listed.has(key)) problems.push(`${where}: listed twice`)
      listed.add(key)
      const card = catalog.cards.find((x) => x.id === n.card)
      const rule = card?.rules.find((x) => x.id === n.rule)
      if (!card) problems.push(`${where}: unknown card '${n.card}'`)
      else if (!rule)
        problems.push(`${where}: ${n.card} has no rule '${n.rule}'`)
      else if (!rule.note) problems.push(`${where}: the rule has no note`)
      else if (n.note_hash !== noteHash(rule.note)) {
        const kind = list === 'plain_rule_notes' ? 'plain' : 'about payment'
        problems.push(
          `${where}: the note changed since it was approved; re-review it, and only if it's still ${kind} set note_hash to ${noteHash(rule.note)}`,
        )
      } else if (
        'quote' in n &&
        typeof n.quote === 'string' &&
        !rule.note.includes(n.quote)
      )
        problems.push(`${where}: the quote is not in the rule note`)
    }
  }
  problems.push(...purchaseWordProblems(catalog, merchantIds, evidence))
  const offerDays: OfferDays[] = []
  for (const d of perks.offer_days ?? []) {
    const where = `perks offer_days ${d.card}`
    if (
      offerDays.some(
        (x) =>
          x.card === d.card &&
          x.ended === d.ended &&
          (!d.ended || (sameOffer(x.offer, d.offer) && x.days === d.days)),
      )
    )
      problems.push(`${where}: listed twice`)
    offerDays.push(d)
    const card = catalog.cards.find((x) => x.id === d.card)
    const offer = card?.welcome_offer
    const isQuoted = (e: OfferDays['evidence'][number]) =>
      card?.evidence.some(
        (x) =>
          x.rule === 'welcome_offer' && x.url === e.url && x.quote === e.quote,
      ) === true
    // An offer that waits for one purchase keeps its entry once it ends.
    const keep =
      d.offer.spend === 0
        ? '; if that offer ended, keep this entry and add `ended: true`, so a bonus tracked at it still waits for its purchase'
        : ''
    if (d.ended) {
      if (!card)
        problems.push(`${where}: card '${d.card}' is not in the catalog`)
      problems.push(...quoteLengthProblems(where, d.evidence))
      if (d.offer.spend > 0)
        problems.push(
          `${where}: only an offer with no minimum spend keeps its entry once it ends; remove this one`,
        )
      if (
        offer &&
        sameOffer(d.offer, offer) &&
        d.evidence.every((e) => isQuoted(e))
      )
        problems.push(
          `${where}: it's marked ended, but it's still the card's welcome offer`,
        )
    } else {
      evidence(where, d.card, d.evidence)
      if (card && !offer)
        problems.push(`${where}: ${d.card} has no welcome offer${keep}`)
      else if (offer && !sameOffer(d.offer, offer))
        problems.push(
          `${where}: its offer isn't the card's welcome offer${keep}`,
        )
      for (const e of d.evidence)
        if (card && !isQuoted(e))
          problems.push(
            `${where}: '${e.quote}' isn't one of its welcome_offer quotes`,
          )
    }
    if (Math.round((d.days * 12) / 365) !== d.offer.months)
      problems.push(
        `${where}: ${String(d.days)} days isn't about the offer's ${String(d.offer.months)} months`,
      )
    const days = new RegExp(`\\b${String(d.days)} days\\b`)
    if (!d.evidence.some((e) => days.test(e.quote)))
      problems.push(`${where}: no quote says ${String(d.days)} days`)
    if (
      d.offer.spend === 0 &&
      !d.evidence.some((e) => /\bpurchase\b/i.test(e.quote))
    )
      problems.push(`${where}: no quote says it takes a purchase`)
    for (const m of d.outside ?? [])
      if (!merchantIds.has(m))
        problems.push(`${where}: '${m}' is not a merchant`)
      else if (!d.evidence.some((e) => saysOutside(catalog, m, e.quote)))
        problems.push(`${where}: no quote says the purchase is outside ${m}`)
  }
  problems.push(...feeBaselineProblems(catalog))
  problems.push(...tripCreditsProblems(catalog))
  problems.push(...cardPerksProblems(catalog, merchantIds))
  problems.push(...accountTermsProblems(catalog))
  problems.push(...cheaperVersionsProblems(catalog))
  problems.push(...cardNamesProblems(catalog, merchantIds))
  problems.push(...cardPillsProblems(catalog))
  if (EVERY_FEE_CARD_HAS_PERKS) problems.push(...missingCardPerks(catalog))
  return problems
}

// A category's words as a quote may say them: its name and aliases, each
// without a plural "s" ("hotel" for Hotels, "airline" for airlines).
function categoryWords(catalog: Catalog, id: string): string[] {
  const category = catalog.categories.find((c) => c.id === id)
  if (!category) return []
  return [category.name, ...category.aliases].map((w) =>
    w.toLowerCase().replace(/s$/, ''),
  )
}

const SAYS_US = /\bU\.S\.|\bUnited States\b/

// A quote names a word only as a whole word, plural or not: "Avis" isn't
// in "Avison", nor "travel" in "TravelBank".
const namesWord = (quote: string, word: string) =>
  new RegExp(
    `(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:s|es)?(?![\\p{L}\\p{N}])`,
    'u',
  ).test(quote)

// data/perks.yaml's trip_credits: each a matched credit on file, listed once,
// whose quotes name every kind of booking it's tagged with (and the U.S.
// when it pays only there), and whose own `match` covers each kind: a
// category it is or is part of, a travel site booking that books it, or a
// store in it. `travel` stands for whatever a travel site's credit books.
function tripCreditsProblems(catalog: Catalog): string[] {
  const tags = catalog.perks?.trip_credits ?? []
  const problems: string[] = []
  const categories = new Set(catalog.categories.map((c) => c.id))
  const seen = new Set<string>()
  for (const t of tags) {
    const where = `perks trip_credits ${t.card} ${t.credit}`
    if (seen.has(`${t.card} ${t.credit}`))
      problems.push(`${where}: listed twice`)
    seen.add(`${t.card} ${t.credit}`)
    const card = catalog.cards.find((c) => c.id === t.card)
    if (!card) {
      problems.push(`${where}: card '${t.card}' is not in the catalog`)
      continue
    }
    const credit = card.credits.find((c) => c.id === t.credit)
    if (!credit) {
      problems.push(`${where}: ${t.card} has no credit '${t.credit}'`)
      continue
    }
    const { match } = credit
    if (match === undefined) {
      problems.push(
        `${where}: a listed credit pays on no booking earnrate can match`,
      )
      continue
    }
    const quotes = card.evidence
      .filter((e) => e.rule === t.credit)
      .map((e) => e.quote.toLowerCase())
    const merchants = (match.merchants ?? []).map((id) => ({
      id,
      merchant: findMerchant(catalog, id),
      site: (catalog.travelSites ?? []).find((s) => s.merchant === id),
    }))
    for (const kind of t.books) {
      if (!categories.has(kind)) {
        problems.push(`${where}: '${kind}' is not a category`)
        continue
      }
      // A store of that kind the credit matches, named, names the kind too:
      // "the Uber, Uber Eats and/or Postmates apps" names rides and dining.
      const words = [
        ...categoryWords(catalog, kind),
        ...merchants.flatMap((m) =>
          m.merchant !== undefined &&
          m.merchant.kind === undefined &&
          categoryMatches(kind, m.merchant.category)
            ? [m.merchant.name.toLowerCase()]
            : [],
        ),
      ]
      if (!quotes.some((q) => words.some((w) => namesWord(q, w))))
        problems.push(`${where}: no quote for the credit names ${kind}`)
      const covered =
        (match.categories ?? []).some((c) => categoryMatches(c, kind)) ||
        (kind === 'travel'
          ? merchants.length > 0 &&
            merchants.every(
              (m) =>
                m.merchant?.kind === 'portal' || m.merchant?.kind === 'booking',
            )
          : merchants.some(
              (m) =>
                m.site?.books.includes(kind) === true ||
                (m.merchant !== undefined &&
                  m.merchant.kind === undefined &&
                  categoryMatches(kind, m.merchant.category)),
            ))
      if (!covered)
        problems.push(`${where}: the credit's match doesn't cover ${kind}`)
    }
    if (
      t.us_only === true &&
      !card.evidence.some((e) => e.rule === t.credit && SAYS_US.test(e.quote))
    )
      problems.push(`${where}: no quote for the credit names the U.S.`)
  }
  return problems
}

// Every fee card needs a card_perks entry in data/perks.yaml.
const EVERY_FEE_CARD_HAS_PERKS: boolean = true

// Fee cards with no card_perks entry (an empty `perks: []` counts).
export function missingCardPerks(catalog: Catalog): string[] {
  const listed = new Set((catalog.perks?.card_perks ?? []).map((c) => c.card))
  return catalog.cards
    .filter((c) => (c.annual_fee ?? 0) > 0 && !listed.has(c.id))
    .map((c) => `perks card_perks: fee card ${c.id} has no entry`)
}

// Each baseline card is one open to applications, with no fee and no
// membership, that earns exactly `rate` on every purchase at its currency's
// default value: no rule of any kind (a merchant's, a travel site's, a dated
// one) at another rate, no cap that drops it, no intro rate, no picks. Card
// files can't say a rate needs another account or the card an invitation, so
// the list itself is kept to cards anyone can apply for.
function feeBaselineProblems(catalog: Catalog): string[] {
  const baseline = catalog.perks?.fee_baseline
  if (!baseline) return []
  const problems: string[] = []
  for (const id of duplicates(baseline.cards))
    problems.push(`perks fee_baseline: ${id} listed twice`)
  const want = String(baseline.rate)
  for (const id of baseline.cards) {
    const where = `perks fee_baseline ${id}`
    const card = catalog.cards.find((c) => c.id === id)
    if (!card) {
      problems.push(`${where}: card '${id}' is not in the catalog`)
      continue
    }
    const value =
      catalog.currencies.find((c) => c.id === card.currency)?.value_cents ?? 0
    const pct = (rate: number) => rate * value
    const off = (rate: number) => Math.abs(pct(rate) - baseline.rate) > 1e-9
    if (card.annual_fee !== 0)
      problems.push(`${where}: has an annual fee, or none on file`)
    else if (card.requires_membership !== undefined)
      problems.push(`${where}: needs a membership`)
    else if (card.applications_closed !== undefined)
      problems.push(`${where}: is closed to applications`)
    else if (card.network === 'store')
      problems.push(`${where}: works only at its store`)
    else if (off(card.base_rate))
      problems.push(
        `${where}: earns ${String(pct(card.base_rate))}%, not ${want}%`,
      )
    else {
      if (card.choices.length > 0) problems.push(`${where}: has category picks`)
      for (const intro of card.intro_rates)
        problems.push(`${where}: has an intro rate (${intro.id})`)
      for (const rule of card.rules) {
        if (off(rule.rate))
          problems.push(
            `${where}: rule ${rule.id} earns ${String(pct(rule.rate))}%, not ${want}%`,
          )
        const cap =
          typeof rule.cap === 'string'
            ? card.caps.find((c) => c.id === rule.cap)
            : rule.cap
        if (cap && off(cap.then_rate))
          problems.push(
            `${where}: rule ${rule.id} earns ${String(pct(cap.then_rate))}% past its cap, not ${want}%`,
          )
      }
    }
  }
  return problems
}

// Each whole figure in a text, with its `$` or `%`, in one form ("$1,000.00"
// and "$1000" are both "$1000"): "15%" holds no "5%", "$100" no "$1".
function figures(text: string): string[] {
  return [
    ...text.matchAll(
      /(?<![\d,.])(\$?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(%?)(?![\d,]*\d)/g,
    ),
  ].map(
    ([, dollar, whole = '', fraction, percent]) =>
      `${dollar ?? ''}${String(Number(whole.replaceAll(',', '') + (fraction ?? '')))}${percent ?? ''}`,
  )
}

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}+&']+/u)
    .filter(Boolean)

// data/perks.yaml's card_names: each card, store and currency exists and is
// listed once; a former name's quote holds each of its words; the name shown
// is three words at most, all found by a search, and says something the
// card's own names don't.
function cardNamesProblems(
  catalog: Catalog,
  merchantIds: ReadonlySet<string>,
): string[] {
  const names = catalog.perks?.card_names
  if (!names) return []
  const problems: string[] = []
  const words = (text: string) =>
    text
      .toLowerCase()
      .replace(/[.'’®™℠]/g, '')
      .split(/[^a-z0-9+]+/)
      .filter((w) => w !== '')
  const formerProblems = (
    where: string,
    former: CardNames['programs'][number]['former'],
  ) => {
    for (const f of former) {
      if (!('evidence' in f)) continue
      problems.push(...quoteLengthProblems(where, f.evidence))
      const quoted = new Set(f.evidence.flatMap((e) => words(e.quote)))
      if (!words(f.name).every((w) => quoted.has(w)))
        problems.push(`${where}: no quote names '${f.name}'`)
    }
  }
  for (const id of duplicates(names.cards.map((c) => c.id)))
    problems.push(`perks card_names ${id}: listed twice`)
  for (const entry of names.cards) {
    const where = `perks card_names ${entry.id}`
    const card = catalog.cards.find((c) => c.id === entry.id)
    if (!card) {
      problems.push(`${where}: not a card in the catalog`)
      continue
    }
    formerProblems(where, entry.former ?? [])
    for (const m of entry.of ?? [])
      if (!merchantIds.has(m))
        problems.push(`${where}: '${m}' is not a merchant`)
    if (entry.shown === undefined) continue
    const shown = words(entry.shown)
    const own = new Set(words(`${card.name} ${card.short_name ?? ''}`))
    const found = new Set(
      otherNames(catalog, card).flatMap((n) => words(n.name)),
    )
    if (shown.length > 3)
      problems.push(`${where}: '${entry.shown}' is over three words`)
    if (shown.every((w) => own.has(w)))
      problems.push(`${where}: its own name already says '${entry.shown}'`)
    if (!shown.every((w) => found.has(w)))
      problems.push(`${where}: a search for '${entry.shown}' misses it`)
  }
  for (const id of duplicates(names.programs.map((p) => p.currency)))
    problems.push(`perks card_names ${id}: listed twice`)
  for (const p of names.programs) {
    const where = `perks card_names ${p.currency}`
    if (!catalog.currencies.some((c) => c.id === p.currency))
      problems.push(`${where}: not a currency`)
    formerProblems(where, p.former)
  }
  return problems
}

// data/perks.yaml's card_pills: each currency and membership exists, is one a
// card has, and is listed once in its list.
function cardPillsProblems(catalog: Catalog): string[] {
  const pills = catalog.perks?.card_pills
  if (!pills) return []
  const check = (list: string, ids: string[], used: (string | undefined)[]) => [
    ...duplicates(ids).map((id) => `perks card_pills ${list}: ${id} is twice`),
    ...ids
      .filter((id) => !used.includes(id))
      .map((id) => `perks card_pills ${list}: no card has '${id}'`),
  ]
  const { cards } = catalog
  return [
    ...check(
      'rewards',
      pills.rewards.map((x) => x.currency),
      cards.map((c) => c.currency),
    ),
    ...check(
      'members',
      pills.members.map((x) => x.membership),
      cards.map((c) => c.requires_membership),
    ),
  ]
}

// data/perks.yaml's cheaper_versions: each card once, with a fee, and each
// version one its holder could ask the same bank for today.
function cheaperVersionsProblems(catalog: Catalog): string[] {
  const list = catalog.perks?.cheaper_versions ?? []
  const byId = new Map(catalog.cards.map((c) => [c.id, c]))
  const problems = duplicates(list.map((v) => v.card)).map(
    (id) => `perks cheaper_versions ${id}: listed twice`,
  )
  for (const { card: id, versions } of list) {
    const where = `perks cheaper_versions ${id}`
    const card = byId.get(id)
    const fee = card?.annual_fee ?? 0
    if (card === undefined || fee <= 0) {
      problems.push(`${where}: not a card on file with an annual fee`)
      continue
    }
    for (const twice of duplicates(versions))
      problems.push(`${where}: ${twice} listed twice`)
    for (const v of versions) {
      const version = byId.get(v)
      const wrong =
        version === undefined
          ? 'is not in the catalog'
          : version.issuer !== card.issuer
            ? 'is from another bank'
            : version.business !== card.business
              ? 'is not for the same kind of customer'
              : version.applications_closed !== undefined
                ? 'is closed to applications'
                : version.annual_fee === undefined || version.annual_fee >= fee
                  ? 'has no lower annual fee'
                  : null
      if (wrong !== null) problems.push(`${where}: ${v} ${wrong}`)
    }
  }
  return problems
}

// A date as an issuer writes it: "1/1/27", "1/1/2027", "January 1, 2027".
function saysDate(quote: string, date: string): boolean {
  const [year = '', month = '', day = ''] = date.split('-')
  const [m, d] = [String(Number(month)), String(Number(day))]
  return [
    `${m}/${d}/${year}`,
    `${m}/${d}/${year.slice(2)}`,
    `${MONTH_NAMES[Number(month) - 1] ?? ''} ${d}, ${year}`,
  ].some((said) => new RegExp(`(?<![\\d/])${said}(?!\\d)`, 'i').test(quote))
}

// data/perks.yaml's side_currencies and account_terms: each card listed once,
// with credits of its own to end and perks that take a free place in its
// order; its start, the older accounts' terms, the opt-out, how it counts the
// anniversary, each credit it ends and each perk quoted, from the entry's own pages, and nothing else.
// The card can have no intro rates: a year ahead reads the opening day of a
// card listed here, which would start them (projectedWallet).
function accountTermsProblems(catalog: Catalog): string[] {
  const perks = catalog.perks
  if (!perks) return []
  const problems: string[] = []
  const currencies = new Set<string>()
  const quoteLength = (where: string, quote: string) => {
    const n = quote.trim().split(/\s+/).length
    if (n < 3 || n > 20)
      problems.push(`${where}: quote should be 3-20 words, not ${String(n)}`)
  }
  for (const s of perks.side_currencies ?? []) {
    const where = `perks side_currencies ${s.name}`
    if (currencies.has(s.name)) problems.push(`${where}: listed twice`)
    currencies.add(s.name)
    for (const e of s.evidence) quoteLength(where, e.quote)
    const said = figures(s.evidence.map((e) => e.quote).join(' '))
    if (s.worth !== undefined && s.note === undefined)
      problems.push(`${where}: counted, it needs a note on its limits`)
    if (!figures(s.note ?? '').every((f) => said.includes(f)))
      problems.push(`${where}: no quote has every figure of its note`)
  }
  const paid = (
    where: string,
    p: { label: string; pays?: { in: string; amount: number } | undefined },
  ) => {
    if (p.pays === undefined) return
    if (!currencies.has(p.pays.in))
      problems.push(`${where}: '${p.pays.in}' isn't in side_currencies`)
    if (!p.label.startsWith(`${money(p.pays.amount)} ${p.pays.in}`))
      problems.push(`${where}: its label isn't what it pays`)
  }
  for (const entry of perks.card_perks ?? [])
    for (const p of entry.perks)
      if (p.kind === 'special')
        paid(`perks card_perks ${entry.card} ${String(p.order)}`, p)

  const terms = perks.account_terms
  if (!terms) return problems
  const pages = new Set(terms.source_urls.map((u) => u.split('#')[0]))
  const wanted = new Set<string>()
  const seen = new Set<string>()
  for (const t of terms.cards) {
    const where = `perks account_terms ${t.card}`
    if (seen.has(t.card)) problems.push(`${where}: listed twice`)
    seen.add(t.card)
    const card = catalog.cards.find((c) => c.id === t.card)
    if (!card) {
      problems.push(`${where}: card '${t.card}' is not in the catalog`)
      continue
    }
    if (card.intro_rates.length > 0)
      problems.push(`${where}: a card with intro rates isn't supported`)
    const quotes = (rule: string) => {
      wanted.add(`${t.card}.${rule}`)
      const found = terms.evidence.filter((e) => e.rule === `${t.card}.${rule}`)
      if (found.length === 0) problems.push(`${where}: no quote for ${rule}`)
      return found.map((e) => e.quote)
    }
    const from = quotes('from')
    if (from.length > 0 && !from.some((q) => saysDate(q, t.from)))
      problems.push(`${where}: no quote for from says ${t.from}`)
    if (!quotes('earlier').every((q) => /anniversary/i.test(q)))
      problems.push(`${where}: a quote for earlier has no anniversary`)
    if (t.opt_out && !quotes('opt-out').every((q) => /opt out/i.test(q)))
      problems.push(`${where}: a quote for opt-out doesn't say so`)
    if (
      t.anniversary &&
      !quotes('anniversary').every((q) => /billing cycle/i.test(q))
    )
      problems.push(`${where}: a quote for anniversary has no billing cycle`)
    for (const id of t.ends) {
      if (!card.credits.some((c) => c.id === id))
        problems.push(`${where}: ${t.card} has no credit '${id}'`)
      quotes(id)
    }
    const own = perks.card_perks?.find((p) => p.card === t.card)?.perks ?? []
    const kept = own.filter((p) => !t.perks.some((n) => n.order === p.order))
    const orders = [...kept, ...t.perks].map((p) => p.order)
    if (orders.sort((a, b) => a - b).some((o, i) => o !== i + 1))
      problems.push(
        `${where}: with its new perks, order should run 1 to ${String(orders.length)}`,
      )
    if (
      kept.filter((p) => p.kind === 'special').length + t.perks.length >
      SPECIAL_PERKS_MAX
    )
      problems.push(`${where}: more than two special perks`)
    for (const p of t.perks) {
      const at = `${where} perk.${String(p.order)}`
      const quoted = figures(quotes(`perk.${String(p.order)}`).join(' '))
      paid(at, p)
      if (!figures(p.label).every((f) => quoted.includes(f)))
        problems.push(`${at}: no quote has every figure of '${p.label}'`)
    }
  }
  for (const e of terms.evidence) {
    const where = `perks account_terms ${e.rule}`
    if (!pages.has(e.url.split('#')[0]))
      problems.push(`${where}: ${e.url} isn't in its source_urls`)
    quoteLength(where, e.quote)
    if (!wanted.has(e.rule)) problems.push(`${where}: a quote for nothing`)
  }
  return problems
}

// data/perks.yaml's card_perks, brands and brand_prices: each card listed
// once and its perks shown in order 1..n; a label only on `special` (at most
// two a card), every figure of it in a quote; every word of `with` in one
// quote; a brand (which makes a perk counted) only on a counted kind, for a
// brand that lists the card and has a price for it; each brand price quoted
// from the brand's own page.
function cardPerksProblems(
  catalog: Catalog,
  merchantIds: ReadonlySet<string>,
): string[] {
  const perks = catalog.perks
  if (!perks) return []
  const problems: string[] = []
  const counted = new Set<string>(COUNTED_PERK_KINDS)
  const brandOf = new Map<string, string>()
  const brands = new Set<string>()
  for (const b of perks.brands ?? []) {
    const where = `perks brand ${b.merchant}`
    if (brands.has(b.merchant)) problems.push(`${where}: listed twice`)
    brands.add(b.merchant)
    if (!merchantIds.has(b.merchant))
      problems.push(`${where}: '${b.merchant}' is not a merchant`)
    if (b.short_name !== undefined) {
      const full =
        [...catalog.merchants.seed, ...catalog.merchants.overrides].find(
          (m) => m.id === b.merchant,
        )?.name ?? ''
      const words = new Set(full.toLowerCase().split(/\s+/))
      if (b.short_name.length >= full.length)
        problems.push(
          `${where}: short_name '${b.short_name}' isn't shorter than '${full}'`,
        )
      else if (
        !b.short_name
          .toLowerCase()
          .split(/\s+/)
          .every((w) => words.has(w))
      )
        problems.push(
          `${where}: short_name '${b.short_name}' isn't made of the words of '${full}'`,
        )
    }
    for (const id of duplicates(b.cards))
      problems.push(`${where}: ${id} listed twice`)
    for (const id of b.cards) {
      if (!catalog.cards.some((c) => c.id === id))
        problems.push(`${where}: card '${id}' is not in the catalog`)
      const other = brandOf.get(id)
      if (other !== undefined && other !== b.merchant)
        problems.push(`${where}: ${id} is already ${other}'s`)
      brandOf.set(id, b.merchant)
    }
  }
  const seen = new Set<string>()
  for (const entry of perks.card_perks ?? []) {
    const where = `perks card_perks ${entry.card}`
    if (seen.has(entry.card)) problems.push(`${where}: listed twice`)
    seen.add(entry.card)
    if (!catalog.cards.some((c) => c.id === entry.card)) {
      problems.push(`${where}: card '${entry.card}' is not in the catalog`)
      continue
    }
    const orders = entry.perks.map((p) => p.order).sort((a, b) => a - b)
    if (orders.some((o, i) => o !== i + 1))
      problems.push(`${where}: order should run 1 to ${String(orders.length)}`)
    if (
      entry.perks.filter((p) => p.kind === 'special').length > SPECIAL_PERKS_MAX
    )
      problems.push(`${where}: more than two special perks`)
    const shown = new Set<string>()
    for (const perk of entry.perks) {
      const at = `${where} ${String(perk.order)} ${perk.kind}`
      problems.push(...quoteProblems(catalog, at, entry.card, perk.evidence))
      const quotes = perk.evidence.map((e) => e.quote).join(' ')
      const label = perkLabel(perk)
      const key = `${label} ${perk.with ?? ''}`
      if (shown.has(key)) problems.push(`${at}: shown twice`)
      shown.add(key)
      if (perk.kind === 'special') {
        const quoted = new Set(figures(quotes))
        for (const figure of label.match(/\$?\d[\d,.]*%?/g) ?? []) {
          const whole = figures(figure)
          if (whole.length === 0 || !whole.every((f) => quoted.has(f)))
            problems.push(
              `${at}: no quote has the label's ${figure.replace(/[.,]$/, '')}`,
            )
        }
      }
      if (perk.with !== undefined) {
        const wanted = words(perk.with)
        const [closest = []] = perk.evidence
          .map((e) => {
            const said = new Set(words(e.quote))
            return wanted.filter((w) => !said.has(w))
          })
          .sort((a, b) => a.length - b.length)
        if (closest.length > 0)
          problems.push(
            `${at}: no one quote has every word of with '${perk.with}', the closest lacks: ${closest.join(', ')}`,
          )
      }
      if (perk.brand !== undefined) {
        if (!counted.has(perk.kind))
          problems.push(`${at}: only a counted kind takes a brand`)
        else if (brandOf.get(entry.card) !== perk.brand)
          problems.push(
            `${at}: brand '${perk.brand}' isn't a brand that lists ${entry.card}`,
          )
        else if (!perkPrice(perks, perk))
          problems.push(
            `${at}: brand '${perk.brand}' has no brand_prices row for ${perk.kind}`,
          )
      }
    }
  }
  const prices = perks.brand_prices
  if (prices) {
    const pages = new Set(prices.source_urls.map((u) => u.split('#')[0]))
    for (const e of prices.evidence) {
      const where = `perks brand_prices ${e.rule}`
      if (!pages.has(e.url.split('#')[0]))
        problems.push(`${where}: ${e.url} isn't in its source_urls`)
      const n = e.quote.trim().split(/\s+/).length
      if (n < 3 || n > 20)
        problems.push(`${where}: quote should be 3-20 words, not ${String(n)}`)
    }
    const priced = new Set<string>()
    for (const p of prices.prices) {
      const rule = `${p.merchant}.${p.kind}`
      const where = `perks brand_prices ${rule}`
      if (priced.has(rule)) problems.push(`${where}: listed twice`)
      priced.add(rule)
      if (!brands.has(p.merchant))
        problems.push(`${where}: '${p.merchant}' isn't in brands`)
      const [price = ''] = figures(money(p.each_way))
      if (
        !prices.evidence.some(
          (e) => e.rule === rule && figures(e.quote).includes(price),
        )
      )
        problems.push(`${where}: no quote states ${money(p.each_way)}`)
    }
    for (const e of prices.evidence)
      if (!priced.has(e.rule))
        problems.push(`perks brand_prices ${e.rule}: a quote for no price`)
  }
  return problems
}

// People read change summaries (card pages' Recent changes, /changes,
// search_cards), so none names a file, a path or a field in backticks or
// snake_case: data/CHANGELOG.md is the place for those.
const DEVELOPER_TEXT =
  /\b(data|src|scripts|site|ios|remote|tests)\/|\w\.(ya?ml|tsx?|json|md)\b|`|\b[a-z]+_[a-z_]+\b/

export function changeSummaryProblems(releases: Release[]): string[] {
  return releases.flatMap((r) =>
    r.changes.flatMap((c) => {
      const found = c.summary?.match(DEVELOPER_TEXT)?.[0]
      return found === undefined
        ? []
        : [
            `${r.version}: a change summary says "${found}"; say what changed for a person, with no file, path or field name`,
          ]
    }),
  )
}

export function catalogProblems(catalog: Catalog): string[] {
  const problems: string[] = []
  const categories = new Set(catalog.categories.map((c) => c.id))

  for (const [kind, ids] of [
    ['category', catalog.categories.map((c) => c.id)],
    ['currency', catalog.currencies.map((c) => c.id)],
    ['card', catalog.cards.map((c) => c.id)],
    ['membership', catalog.memberships.map((m) => m.id)],
    ['issuer', catalog.issuers.map((i) => i.id)],
  ] as const) {
    for (const id of duplicates(ids))
      problems.push(`duplicate ${kind} id '${id}'`)
  }
  for (const { id } of catalog.categories) {
    const dot = id.lastIndexOf('.')
    if (dot !== -1 && !categories.has(id.slice(0, dot))) {
      problems.push(`category ${id}: parent '${id.slice(0, dot)}' is missing`)
    }
  }
  const cardIds = new Set(catalog.cards.map((c) => c.id))
  for (const { id, cards = [] } of catalog.categories)
    for (const card of cards)
      if (!cardIds.has(card))
        problems.push(`category ${id}: card '${card}' is not in the catalog`)
  const related = (a: string, b: string) =>
    a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`)
  for (const { id, excludes = [] } of catalog.categories)
    for (const other of excludes)
      if (!categories.has(other) || related(id, other))
        problems.push(
          `category ${id}: excludes '${other}', which isn't a separate category`,
        )
  for (const { id, page } of catalog.categories) {
    if (page === undefined) continue
    const target = catalog.categories.find((c) => c.id === page)
    if (!target || page === id)
      problems.push(`category ${id}: page '${page}' is not another category`)
    else if (target.page !== undefined)
      problems.push(
        `category ${id}: page '${page}' has no page of its own either`,
      )
  }

  const { seed, overrides } = catalog.merchants
  problems.push(...merchantProblems('seed', seed, categories))
  problems.push(...merchantProblems('overrides', overrides, categories))

  problems.push(...lookupProblems(catalog))

  const merchantIds = new Set([...seed, ...overrides].map((m) => m.id))
  for (const m of [...seed, ...overrides]) {
    for (const via of m.booked_via) {
      if (!merchantIds.has(via))
        problems.push(`merchant ${m.id}: booked_via '${via}' is not a merchant`)
    }
  }
  const all = new Map([...seed, ...overrides].map((m) => [m.id, m]))
  for (const m of all.values()) {
    if (m.brand_of === undefined) continue
    const parent = all.get(m.brand_of)
    if (!parent)
      problems.push(
        `merchant ${m.id}: brand_of '${m.brand_of}' is not a merchant`,
      )
    else if (parent.brand_of !== undefined)
      problems.push(
        `merchant ${m.id}: brand_of '${m.brand_of}' is itself a brand of '${parent.brand_of}'`,
      )
  }
  for (const m of catalog.memberships)
    for (const id of m.members_shop_at)
      if (!merchantIds.has(id))
        problems.push(
          `membership ${m.id}: members_shop_at '${id}' is not a merchant`,
        )
  problems.push(...perksProblems(catalog, merchantIds))
  problems.push(...protectionsProblems(catalog))
  problems.push(...travelSitesProblems(catalog, all))
  problems.push(...cruiseProblems(catalog))
  problems.push(...purchaseTermsProblems(catalog, merchantIds))
  problems.push(...autoPayProblems(catalog, merchantIds))
  problems.push(...territoriesProblems(catalog))
  const issuers = new Set(catalog.issuers.map((i) => i.id))
  const sideCredits = new Set(
    (catalog.perks?.side_currencies ?? [])
      .filter((s) => s.worth !== undefined)
      .map((s) => sideCreditId(s.name)),
  )
  for (const card of catalog.cards) {
    // A second currency counted as a credit is quoted with its perk.
    const credits = card.credits.filter((c) => !sideCredits.has(c.id))
    problems.push(...cardProblems({ ...card, credits }, catalog, merchantIds))
    if (!issuers.has(card.issuer))
      problems.push(
        `${card.id}: unknown issuer '${card.issuer}' (data/issuers.yaml)`,
      )
  }
  return problems
}

// Saved cards the catalog doesn't hold (a newer version's, or a typo), by
// where they are in the wallet: there's no name to give, only a raw id.
export function unknownCards(wallet: Wallet, catalog: Catalog): string[] {
  const known = new Set(catalog.cards.map((c) => c.id))
  const missing = (held: { id: string }[], called: string) =>
    held.flatMap(({ id }, i) =>
      known.has(id)
        ? []
        : `${called} ${String(i + 1)} in your wallet isn't in this version of earnrate`,
    )
  return [
    ...missing(wallet.cards, 'card'),
    ...missing(wallet.past_cards ?? [], 'past card'),
  ]
}

export function walletProblems(wallet: Wallet, catalog: Catalog): string[] {
  const problems = unknownCards(wallet, catalog)
  const cards = new Map(catalog.cards.map((c) => [c.id, c]))
  const currencies = new Map(catalog.currencies.map((c) => [c.id, c]))

  if ((wallet.version ?? 1) > WALLET_VERSION)
    problems.push(
      `wallet: saved by a newer earnrate (format ${String(wallet.version)}); update earnrate to read it`,
    )

  for (const id of duplicates(wallet.cards.map((c) => c.id))) {
    problems.push(`wallet: card '${id}' is listed twice`)
  }
  const issuers = new Set(catalog.cards.map((c) => c.issuer))
  for (const id of wallet.skipped_issuers ?? [])
    if (!issuers.has(id))
      problems.push(`wallet skipped_issuers: no card is from '${id}'`)
  for (const [id, valuation] of Object.entries(wallet.valuations)) {
    const currency = currencies.get(id)
    if (!currency) {
      problems.push(`wallet valuations: unknown currency '${id}'`)
      continue
    }
    if (typeof valuation === 'object' && valuation.redemption !== undefined) {
      if (currency.redemptions?.[valuation.redemption] === undefined) {
        problems.push(
          `wallet valuations ${id}: unknown redemption '${valuation.redemption}'`,
        )
      }
    }
  }

  for (const held of wallet.cards) {
    const where = `wallet card ${held.id}`
    if (held.anniversary !== undefined && !isAnniversary(held.anniversary))
      problems.push(`${where}: anniversary '${held.anniversary}' isn't a date`)
    const card = cards.get(held.id)
    if (!card) continue
    const capKeys = new Set([
      ...card.caps.map((c) => c.id),
      ...card.rules.filter((r) => typeof r.cap === 'object').map((r) => r.id),
    ])
    for (const key of Object.keys(held.cap_usage)) {
      if (!capKeys.has(key))
        problems.push(`${where} cap_usage: '${key}' is not a cap on this card`)
    }
    const milestoneIds = new Set(card.milestones.map((m) => m.id))
    for (const key of Object.keys(held.milestone_usage ?? {})) {
      if (!milestoneIds.has(key))
        problems.push(
          `${where} milestone_usage: '${key}' is not a spend milestone on this card`,
        )
    }
    for (const key of Object.keys(held.night_values ?? {})) {
      if (!card.free_nights.some((n) => n.id === key))
        problems.push(
          `${where} night_values: '${key}' is not a free night on this card`,
        )
    }
    if (held.chosen) {
      for (const [choiceId, picks] of Object.entries(held.chosen.picks)) {
        const choice = card.choices.find((c) => c.id === choiceId)
        if (!choice) {
          problems.push(`${where} chosen: card has no choice '${choiceId}'`)
          continue
        }
        if (picks.length > choice.pick) {
          problems.push(
            `${where} chosen ${choiceId}: picked ${String(picks.length)}, card allows ${String(choice.pick)}`,
          )
        }
        for (const p of picks) {
          if (!(p in choice.options)) {
            problems.push(
              `${where} chosen ${choiceId}: '${p}' is not an option`,
            )
          }
        }
      }
    }
    for (const ruleId of held.activated) {
      const rule = card.rules.find((r) => r.id === ruleId)
      if (!rule?.requires?.activation) {
        problems.push(
          `${where} activated: '${ruleId}' is not a rule that needs activation`,
        )
      }
    }
  }
  return problems
}

const NUMBER_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven']

// "past 24 months", "48 months", "last five years", "5 years".
export function statesMonths(quote: string, months: number): boolean {
  const q = quote.toLowerCase()
  if (new RegExp(`(^|\\D)${String(months)}[- ]months?\\b`).test(q)) return true
  const years = months / 12
  if (!Number.isInteger(years)) return false
  const spelled = [String(years), NUMBER_WORDS[years]].filter(Boolean)
  return spelled.some((y) =>
    new RegExp(`\\b${y as string}[- ]years?\\b`).test(q),
  )
}
