import type { Cap, Card, Choice, PaymentMethod, Rule } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { Network } from '../schema/common.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { merchantFamily, settledChannel } from '../merchants/resolve.ts'
import { saidTerms, termKey, type SaidTerms } from './gift-cards.ts'
import { EPSILON } from './compare.ts'
import { isUsTerritory } from './countries.ts'
import {
  introCovers,
  introWindows,
  withIntro,
  type IntroWindow,
} from './intro.ts'
import { effectiveMemberships } from './memberships.ts'
import { inEffect, periodKey } from './periods.ts'
import { countsAsUs } from './territories.ts'
import type { Channel, MerchantResolution, Purchase } from './types.ts'
import { lateWaiting } from './wallet-on.ts'

export type PurchaseContext = {
  category: string
  merchantIds: string[] // the merchant and, for a brand, its parent
  mcc: number | null
  channel: Channel | null
  country: string
  asUs?: ReadonlySet<string> // cards whose bank counts `country` as the U.S.
  date: string
  amount: number | null
  memberships: Set<string>
  payment: PaymentMethod | null
  terms?: SaidTerms // what cards' own terms say of what was typed
  inside?: MerchantResolution['inside']
}

// PayPal checkout happens online, so paying through it says the channel.
export const paymentChannel = (
  channel: Channel | null,
  payment: PaymentMethod | null,
): Channel | null => channel ?? (payment === 'paypal' ? 'online' : null)

export function purchaseContext(
  catalog: Catalog,
  wallet: Wallet,
  merchant: MerchantResolution,
  category: string,
  purchase: Pick<Purchase, 'amount' | 'date' | 'country' | 'payment'>,
): PurchaseContext {
  const payment = merchant.cashLike?.through ?? purchase.payment ?? null
  // A category from the caller or Claude can be one bought only online.
  const channel = settledChannel(
    catalog,
    category,
    paymentChannel(merchant.channel, payment),
  )
  const terms = saidTerms(catalog, { ...merchant, channel })
  return {
    category,
    merchantIds: merchantFamily(
      catalog,
      merchant.merchantId ?? merchant.like?.merchantId ?? null,
    ),
    mcc:
      category === merchant.category && merchant.likelyMcc !== null
        ? merchant.likelyMcc
        : singleMcc(catalog, category),
    channel,
    country: purchase.country,
    asUs: countsAsUs(catalog, purchase.country),
    date: purchase.date,
    amount: purchase.amount,
    memberships: new Set(
      effectiveMemberships(
        catalog,
        wallet.memberships,
        wallet.cards.map((c) => c.id),
      ),
    ),
    payment,
    ...(terms && { terms }),
    ...(merchant.inside && { inside: merchant.inside }),
  }
}

// A category with one typical MCC (travel agencies are 4722) implies it, the
// same assumption explanations state.
export function singleMcc(catalog: Catalog, category: string): number | null {
  const mccs = catalog.categories.find((c) => c.id === category)?.mccs ?? []
  return mccs.length === 1 ? (mccs[0] ?? null) : null
}

export const usesUsAcceptance = (country: string) =>
  country === 'US' || isUsTerritory(country)

export function acceptanceIn(merchant: MerchantResolution, country: string) {
  const { accepts } = merchant
  return accepts &&
    !usesUsAcceptance(country) &&
    Network.options.some((n) => !accepts.includes(n))
    ? { merchant: { ...merchant, accepts: null }, unchecked: true }
    : { merchant, unchecked: false }
}

// A store card works only at its own stores; any other card wherever the
// merchant takes its network, which counts as yes when unknown.
export function usableAt(
  card: Card,
  merchant: MerchantResolution,
  country: string,
): boolean {
  if (card.only_at)
    return (
      merchant.merchantId !== null &&
      (card.only_at.includes(merchant.merchantId) ||
        merchant.inside?.cards.includes(card.id) === true)
    )
  return (
    card.network === 'store' ||
    merchant.accepts === null ||
    merchant.accepts.includes(card.network) ||
    !usesUsAcceptance(country)
  )
}

export function categoryMatches(
  ruleCategory: string,
  category: string,
): boolean {
  return category === ruleCategory || category.startsWith(`${ruleCategory}.`)
}

export type CapState = {
  key: string // shared cap id, or the rule id for an inline cap
  cap: Cap
  period: string | null // null when it can't be computed (no anniversary)
  remaining: number // dollars left at the bonus rate this period
}

export type Earning = {
  rule: Rule | null // null for the base rate
  nominalRate: number // with any intro rate
  standardRate: number // without it
  intro: IntroWindow[] // the intro rates that raise nominalRate
  rate: number // after the cap, blended across it when the amount is known
  cap: CapState | null
  // What spending past the cap earns: the cap's own rate, or the card's best
  // uncapped rate for this purchase if that's higher (Freedom Flex's 3%
  // dining once its quarterly 5% is used up).
  afterCap: number | null
  // For a rule paying on a choice, the picked options that cover this
  // purchase.
  picks?: string[]
}

export type CardEvaluation = {
  best: Earning
  // The highest-rate matching rule ignoring caps: spend is booked against its cap.
  nominal: Earning
  needsActivation: Rule[] // would beat `best` if activated
  // Rules that start later, would apply here and can be activated now.
  activateNext: Rule[]
  staleChoice: string | null // the chosen-category period on file, when it isn't current
}

export type PickedCoverage = {
  categories: string[]
  merchants: string[]
  online: { exclude: string[] }[] // picked "any online purchase" options
  // Each picked option's own coverage, by option id.
  options: { id: string; coverage: Omit<PickedCoverage, 'options'> }[]
}

// Whether picked categories, stores or online shopping cover the purchase.
function covers(
  coverage: Omit<PickedCoverage, 'options'>,
  ctx: PurchaseContext,
): boolean {
  const inCategory = (cats: string[]) =>
    cats.some((c) => categoryMatches(c, ctx.category))
  return (
    coverage.merchants.some((id) => ctx.merchantIds.includes(id)) ||
    (ctx.channel === 'online' &&
      coverage.online.some((o) => !inCategory(o.exclude))) ||
    inCategory(coverage.categories)
  )
}

// Worked out once for each set of picks. Shared, so nothing may change it.
const coverages = new WeakMap<Choice, Map<string, PickedCoverage>>()

function coverageOf(choice: Choice, picks: string[]): PickedCoverage {
  const kept = coverages.get(choice) ?? new Map<string, PickedCoverage>()
  coverages.set(choice, kept)
  const key = picks.join()
  const found = kept.get(key)
  if (found) return found
  const coverage = (ids: string[]) => {
    const options = ids.flatMap((p) => choice.options[p] ?? [])
    return {
      categories: options.flatMap((o) => o.categories),
      merchants: options.flatMap((o) => o.merchants),
      online: options.flatMap((o) => (o.online ? [o.online] : [])),
    }
  }
  const made = {
    ...coverage(picks),
    options: picks.map((id) => ({ id, coverage: coverage([id]) })),
  }
  kept.set(key, made)
  return made
}

export function pickedCategories(
  card: Card,
  held: WalletCard,
  date: string,
): { picked: Map<string, PickedCoverage>; staleChoice: string | null } {
  const picked = new Map<string, PickedCoverage>()
  const chosen = held.chosen
  let staleChoice: string | null = null
  for (const choice of card.choices) {
    let picks = chosen?.picks[choice.id]
    if (
      picks &&
      chosen &&
      choice.period !== 'until_changed' &&
      chosen.period !== periodKey(choice.period, date, null)
    ) {
      staleChoice = chosen.period
      picks = undefined
    }
    picks ??= choice.default
    if (!picks) continue
    picked.set(choice.id, coverageOf(choice, picks))
  }
  return { picked, staleChoice }
}

type Applicability = 'applies' | 'needs-activation' | 'no'

// Activating a rotating quarter (Freedom Flex) turns on all its categories:
// rules on the same rotating cap with the same dates share one activation.
export function activationGroup(card: Card, ruleId: string): string[] {
  const rule = card.rules.find((r) => r.id === ruleId)
  const cap =
    typeof rule?.cap === 'string'
      ? card.caps.find((c) => c.id === rule.cap)
      : undefined
  if (!rule || !cap?.rotating) return [ruleId]
  return card.rules
    .filter(
      (r) =>
        r.requires?.activation === true &&
        r.cap === rule.cap &&
        r.valid_from === rule.valid_from &&
        r.valid_to === rule.valid_to,
    )
    .map((r) => r.id)
}

export function isActivated(
  card: Card,
  held: WalletCard,
  ruleId: string,
): boolean {
  return activationGroup(card, ruleId).some((id) => held.activated.includes(id))
}

function applicability(
  card: Card,
  rule: Rule,
  ctx: PurchaseContext,
  held: WalletCard,
  picked: Map<string, PickedCoverage>,
): Applicability {
  const { match, exclude } = rule
  const inCategory = (cats: string[]) =>
    cats.some((c) => categoryMatches(c, ctx.category))
  const key = termKey(card.id, rule.id)
  if (ctx.terms?.unpaid.has(key)) return 'no'
  // PayPal Cashback's terms pay on money sent to other PayPal users, and
  // nothing on money sent any other way, such as Zelle.
  if (
    ctx.terms?.nothing.has(card.id) &&
    !(ctx.terms.sent && rule.requires?.payment !== undefined)
  )
    return 'no'
  const host = ctx.inside?.cards.includes(card.id) ? ctx.inside.at : null
  const named = (ids: string[] | undefined) =>
    ids?.some((id) => ctx.merchantIds.includes(id) || id === host) ?? false

  if (match.categories?.length && !inCategory(match.categories)) return 'no'
  if (match.merchants?.length && !named(match.merchants)) return 'no'
  if (match.mccs?.length && !(ctx.mcc !== null && match.mccs.includes(ctx.mcc)))
    return 'no'
  if (match.choice !== undefined) {
    const covered = picked.get(match.choice)
    if (!covered || !covers(covered, ctx)) return 'no'
  }

  if (exclude?.categories && inCategory(exclude.categories)) return 'no'
  if (named(exclude?.merchants)) return 'no'
  if (exclude?.mccs && ctx.mcc !== null && exclude.mccs.includes(ctx.mcc))
    return 'no'
  if (
    exclude?.payment &&
    ctx.payment !== null &&
    exclude.payment.includes(ctx.payment)
  )
    return 'no'

  if (rule.channel !== 'any' && rule.channel !== ctx.channel) return 'no'
  if (
    rule.geography === 'us_only' &&
    ctx.country !== 'US' &&
    !ctx.asUs?.has(card.id)
  )
    return 'no'
  // Location stands in for billing and processing. A local USD transaction
  // in a U.S. territory doesn't qualify for the foreign-purchase bonus.
  if (
    rule.geography === 'foreign_only' &&
    (ctx.country === 'US' || isUsTerritory(ctx.country))
  )
    return 'no'
  if (!inEffect(rule, ctx.date)) return 'no'
  if (
    rule.min_amount !== undefined &&
    (ctx.amount === null || ctx.amount < rule.min_amount)
  )
    return 'no'
  const membership = rule.requires?.membership
  if (membership !== undefined && !ctx.memberships.has(membership)) return 'no'
  const payment = rule.requires?.payment
  if (payment !== undefined && ctx.payment !== payment) return 'no'
  if (rule.requires?.activation && !isActivated(card, held, rule.id))
    return 'needs-activation'
  return 'applies'
}

// Whether two purchases in the U.S. meet the same rules of every card,
// whatever its holder picks and whenever they're made, so that no card earns
// more on one of them.
export function earnAlike(
  catalog: Catalog,
  a: MerchantResolution,
  b: MerchantResolution,
): boolean {
  const [at, other] = [a, b].map((m) =>
    purchaseContext(
      catalog,
      { valuations: {}, memberships: [], cards: [] },
      m,
      m.category,
      { amount: null, date: '2000-01-01', country: 'US' },
    ),
  )
  if (!at || !other) return false
  return catalog.cards.every((card) =>
    card.rules.every((rule) => {
      const date = rule.valid_from ?? rule.valid_to ?? at.date
      const membership = rule.requires?.membership
      const choice = card.choices.find((c) => c.id === rule.match.choice)
      const chosenIn =
        periodKey(
          choice && choice.period !== 'until_changed'
            ? choice.period
            : 'calendar_year',
          date,
          null,
        ) ?? ''
      const picks = choice ? Object.keys(choice.options) : [null]
      return picks.every((pick) => {
        const held: WalletCard = {
          id: card.id,
          cap_usage: {},
          activated: [],
          ...(choice &&
            pick !== null && {
              chosen: {
                period: chosenIn,
                picks: { [choice.id]: [pick] },
              },
            }),
        }
        const { picked } = pickedCategories(card, held, date)
        const met = (ctx: PurchaseContext) =>
          applicability(
            card,
            rule,
            {
              ...ctx,
              date,
              amount: rule.min_amount ?? null,
              memberships: new Set(
                membership === undefined ? [] : [membership],
              ),
            },
            held,
            picked,
          )
        return met(at) === met(other)
      })
    }),
  )
}

// A cap's key in the wallet's cap_usage: the shared cap's id, or the rule's
// id for a cap written on the rule.
export function capByKey(card: Card, key: string): Cap | undefined {
  const shared = card.caps.find((c) => c.id === key)
  if (shared) return shared
  const inline = card.rules.find((r) => r.id === key)?.cap
  return typeof inline === 'object' ? inline : undefined
}

// How much of a cap has been spent in the period `date` falls in.
export function capUsed(
  cap: Cap,
  key: string,
  held: WalletCard,
  date: string,
): { period: string | null; spent: number } {
  const period = periodKey(cap.period, date, held.anniversary ?? null)
  const usage = held.cap_usage[key]
  return {
    period,
    spent: period !== null && usage?.period === period ? usage.spent : 0,
  }
}

function capState(
  rule: Rule,
  card: Card,
  held: WalletCard,
  date: string,
): CapState | null {
  if (rule.cap === undefined) return null
  const key = typeof rule.cap === 'string' ? rule.cap : rule.id
  const cap = capByKey(card, key)
  if (cap === undefined) return null
  const { period, spent } = capUsed(cap, key, held, date)
  return { key, cap, period, remaining: Math.max(0, cap.amount - spent) }
}

function rateAfterCap(
  rate: number,
  cap: CapState | null,
  afterCap: number,
  amount: number | null,
): number {
  if (!cap) return rate
  if (amount !== null && amount > 0) {
    const inCap = Math.min(amount, cap.remaining)
    return (inCap * rate + (amount - inCap) * afterCap) / amount
  }
  return cap.remaining > 0 ? rate : afterCap
}

// On equal rates an uncapped rule wins, so spend that can earn the same
// without a cap doesn't use one up. Otherwise the earlier rule stays.
function beats(a: Earning, aRate: number, b: Earning, bRate: number): boolean {
  if (aRate !== bRate) return aRate > bRate
  return b.rule !== null && b.cap !== null && a.cap === null
}

export function evaluateCard(
  card: Card,
  held: WalletCard,
  ctx: PurchaseContext,
  activationDate = ctx.date,
): CardEvaluation {
  const { picked, staleChoice } = pickedCategories(card, held, ctx.date)
  const windows = introWindows(card, held, ctx.date)
  const introFor = (ruleId: string | null) =>
    windows.filter((w) => introCovers(w.intro, ruleId))
  const rateOf = (rule: Rule) => withIntro(rule.rate, rule.id, windows)
  const blocked: Rule[] = []
  const applying: Rule[] = []

  for (const rule of card.rules) {
    const status = applicability(card, rule, ctx, held, picked)
    if (status === 'no') continue
    if (status === 'needs-activation') blocked.push(rule)
    else applying.push(rule)
  }

  // A rule at exactly 0 says the purchase earns nothing, so it stands in for
  // the base rate instead of losing to it.
  const none = applying.find((r) => r.rate === 0) ?? null
  const standardRate =
    none?.rate ?? (ctx.terms?.nothing.has(card.id) ? 0 : card.base_rate)
  const baseRate = withIntro(standardRate, none?.id ?? null, windows)
  const base: Earning = {
    rule: none,
    nominalRate: baseRate,
    standardRate,
    intro: introFor(none?.id ?? null),
    rate: baseRate,
    cap: null,
    afterCap: null,
  }
  let best = base
  let nominal = base
  const uncapped = Math.max(
    baseRate,
    ...applying.filter((r) => r.cap === undefined).map(rateOf),
  )

  for (const rule of applying) {
    const cap = capState(rule, card, held, ctx.date)
    const rate = rateOf(rule)
    const afterCap = cap
      ? Math.max(withIntro(cap.cap.then_rate, rule.id, windows, true), uncapped)
      : null
    const earning: Earning = {
      rule,
      nominalRate: rate,
      standardRate: rule.rate,
      intro: introFor(rule.id),
      rate: rateAfterCap(rate, cap, afterCap ?? rate, ctx.amount),
      cap,
      afterCap,
    }
    const choice =
      rule.match.choice === undefined
        ? undefined
        : picked.get(rule.match.choice)
    if (choice)
      earning.picks = choice.options
        .filter((o) => covers(o.coverage, ctx))
        .map((o) => o.id)
    if (beats(earning, earning.rate, best, best.rate)) best = earning
    if (beats(earning, earning.nominalRate, nominal, nominal.nominalRate))
      nominal = earning
  }

  return {
    best,
    nominal,
    needsActivation: blocked.filter((r) => rateOf(r) > best.rate),
    activateNext: card.rules.filter(
      (r) =>
        r.requires?.activation === true &&
        r.valid_from !== undefined &&
        r.valid_from > ctx.date &&
        r.activate_from !== undefined &&
        r.activate_from <= activationDate &&
        (r.activate_by === undefined || r.activate_by >= activationDate) &&
        r.rate > best.rate &&
        applicability(card, r, { ...ctx, date: r.valid_from }, held, picked) ===
          'needs-activation',
    ),
    staleChoice,
  }
}

// The way of paying (one a rule on the card requires) that would earn the
// most on this purchase, when that beats `rate`. Only while the purchase
// doesn't say how it's paid.
export function paymentUpgrade(
  card: Card,
  held: WalletCard,
  ctx: PurchaseContext,
  rate: number,
): { payment: PaymentMethod; rate: number; nominalRate: number } | null {
  if (
    ctx.payment !== null ||
    (ctx.terms?.nothing.has(card.id) && !ctx.terms.sent)
  )
    return null
  let best: {
    payment: PaymentMethod
    rate: number
    nominalRate: number
  } | null = null
  const methods = new Set(
    card.rules.flatMap((r) =>
      r.requires?.payment === undefined ? [] : [r.requires.payment],
    ),
  )
  for (const payment of methods) {
    const paid = evaluateCard(card, held, {
      ...ctx,
      payment,
      channel: paymentChannel(ctx.channel, payment),
    }).best
    if (paid.rate > (best?.rate ?? rate) + EPSILON)
      best = { payment, rate: paid.rate, nominalRate: paid.nominalRate }
  }
  return best
}

// `nominal` is the option's rate before its cap.
export type PickUpgrade = {
  choice: Choice
  option: string
  rate: number
  nominal: number
}

// For a choice with nothing picked this period and no default, the option
// that would earn the most on this purchase once picked, when that beats
// `rate`. Not one whose picks were made late and wait for their day.
export function unpickedUpgrade(
  card: Card,
  held: WalletCard,
  ctx: PurchaseContext,
  rate: number,
): PickUpgrade | null {
  const { picked } = pickedCategories(card, held, ctx.date)
  const late = lateWaiting(card, held, ctx.date)
  let best: PickUpgrade | null = null
  for (const choice of card.choices) {
    if (picked.has(choice.id) || late?.picks[choice.id]) continue
    const period =
      choice.period === 'until_changed'
        ? (held.chosen?.period ?? null)
        : periodKey(choice.period, ctx.date, null)
    const kept =
      held.chosen && held.chosen.period === period ? held.chosen.picks : {}
    for (const option of Object.keys(choice.options)) {
      const there = evaluateCard(
        card,
        {
          ...held,
          chosen: {
            period: period ?? '',
            picks: { ...kept, [choice.id]: [option] },
          },
        },
        ctx,
      ).best
      if (there.rate > (best?.rate ?? rate) + EPSILON)
        best = { choice, option, rate: there.rate, nominal: there.nominalRate }
    }
  }
  return best
}

// Picks made late, waiting for their day, that would beat `rate` here: that
// day, and the choice when others of the card's picks count already.
export function startingUpgrade(
  card: Card,
  held: WalletCard,
  ctx: PurchaseContext,
  rate: number,
): { from: string; choice: string | null } | null {
  const late = lateWaiting(card, held, ctx.date)
  if (late === null) return null
  const { picked } = pickedCategories(card, held, ctx.date)
  const counting = card.choices.some((c) => !c.default && picked.has(c.id))
  const kept =
    held.chosen?.period === late.period ? held.chosen.picks : undefined
  let best: { from: string; choice: string | null; rate: number } | null = null
  for (const [id, ids] of Object.entries(late.picks)) {
    const there = evaluateCard(
      card,
      {
        ...held,
        chosen: { period: late.period, picks: { ...kept, [id]: ids } },
      },
      ctx,
    ).best
    if (there.rate > (best?.rate ?? rate) + EPSILON)
      best = {
        from: late.from[id] ?? '',
        choice: counting ? id : null,
        rate: there.rate,
      }
  }
  return best && { from: best.from, choice: best.choice }
}

// The smallest purchase amount (one a rule on the card asks for) that would
// earn more than `rate`, and what it would earn. Only while the purchase has
// no amount.
export function amountUpgrade(
  card: Card,
  held: WalletCard,
  ctx: PurchaseContext,
  rate: number,
): { amount: number; rate: number; nominalRate: number } | null {
  if (ctx.amount !== null) return null
  const amounts = [
    ...new Set(card.rules.flatMap((r) => r.min_amount ?? [])),
  ].sort((a, b) => a - b)
  for (const amount of amounts) {
    const larger = evaluateCard(card, held, { ...ctx, amount }).best
    if (larger.rate > rate + EPSILON)
      return { amount, rate: larger.rate, nominalRate: larger.nominalRate }
  }
  return null
}
