import {
  byAmount,
  findMerchant,
  normalizeMerchantName,
  resolveMerchantById,
} from '../merchants/resolve.ts'
import { PaymentMethod } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { cardChecked } from './checked.ts'
import { EPSILON } from './compare.ts'
import { counts, creditAt } from './credits.ts'
import {
  activationGroup,
  capUsed,
  evaluateCard,
  isActivated,
  purchaseContext,
  singleMcc,
  usableAt,
  type CapState,
} from './evaluate.ts'
import { openedOn } from './intro.ts'
import { milestoneProgress } from './milestones.ts'
import { addDays, daysBetween, inEffect, periodKey } from './periods.ts'
import {
  foreignFeeFor,
  type RecommendationEntry as Entry,
  type recommend,
  type RecommendOptions,
} from './recommend.ts'
import { rotationGap } from './rotation.ts'
import { cardValuation, currencyValuation } from './valuation.ts'
import { siteBookings } from './travel-sites.ts'
import { isTaxPayment } from './tax-payments.ts'
import { billerFeeText, roundCents } from './text.ts'
import type {
  Channel,
  Confidence,
  MerchantResolution,
  Purchase,
  Recommendation,
  RankedCard,
} from './types.ts'

export type Alternative = { merchant: MerchantResolution; assumed: boolean }

type Condition<K, E> = { kind: K; cardId: string; evidence: E }

export type SettlementCondition =
  | Condition<'unavailable', { merchantId: string | null; category: string }>
  | Condition<'limit', { limit: number }>
  | Condition<'channel', { channel: Channel; effectiveReturnPct: number }>
  | Condition<'coding', { category: string; effectiveReturnPct: number }>
  | Condition<
      'payment',
      {
        payment: PaymentMethod
        affectedCardId: string
        ruleId: string | null
        effectiveReturnPct: number
      }
    >
  | Condition<'foreign-fee', { country: string; assumedFee: number }>
  | Condition<
      'booking',
      {
        merchantId: string | null
        assumed: boolean
        effectiveReturnPct: number
      }
    >
  | Condition<'rotation', { period: string; key: string }>
  | Condition<'cap', CapState>
  | Condition<'amount', { amount: number; category?: string } | CapState>
  | Condition<'activation', { ruleId: string; activateBy: string | null }>
  | Condition<'choice', { choiceId: string; option: string; intro: boolean }>
  | Condition<'intro', { days: number; returnPct: number }>
  | Condition<'valuation', { currency: string; centsPerUnit: number }>
  | Condition<
      'confidence',
      {
        confidence: Confidence
        source: MerchantResolution['source']
        checked: string
        ruleId: string | null
      }
    >
  | Condition<'processor', { category: string }>
  | Condition<'enrollment', { creditId: string; left: number }>

export type AssessedRecommendation = Recommendation & {
  settled: boolean
  conditions: SettlementCondition[]
}

type Context = {
  catalog: Catalog
  wallet: Wallet
  purchase: Purchase
  options: RecommendOptions
  entries: Entry[]
  given: MerchantResolution
  alternatives: Alternative[]
  // The pick depends on which company it is (`namedOnlyText`).
  namesDecide: boolean
  recommend: typeof recommend
  staleAfterDays: number
}

type Scenario = Pick<Context, 'catalog' | 'wallet' | 'purchase'> & {
  merchant: MerchantResolution
}

type Variant = {
  apply: (scenario: Scenario) => Scenario
  condition: (
    alt: RankedCard,
    before: RankedCard,
    scenario: Scenario,
  ) => SettlementCondition | null
}

const MAX_SCENARIOS = 1024

const scenarioCount = (axes: Variant[][]) =>
  axes.reduce((n, variants) => n * (1 + variants.length), 1)

function jointConditions(
  base: Scenario,
  pick: RankedCard,
  dimensions: Variant[][],
  rerank: (scenario: Scenario) => RankedCard | undefined,
): SettlementCondition[] {
  const axes = dimensions.filter((variants) => variants.length)
  if (scenarioCount(axes) > MAX_SCENARIOS)
    return [
      {
        kind: 'limit',
        cardId: pick.cardId,
        evidence: { limit: MAX_SCENARIOS },
      },
    ]

  const conditions = new Map<string, SettlementCondition>()
  type Outcome = { scenario: Scenario; selected: RankedCard | undefined }
  function visit(scenario: Scenario, index: number): Outcome[] {
    const variants = axes[index]
    if (!variants)
      return [
        { scenario, selected: scenario === base ? pick : rerank(scenario) },
      ]

    // Each branch visits the remaining facts in the same order. Comparing
    // corresponding leaves isolates this fact even when it needs another.
    const unchanged = visit(scenario, index + 1)
    const results = [...unchanged]
    for (const variant of variants) {
      const changed = visit(variant.apply(scenario), index + 1)
      results.push(...changed)
      for (const [i, { selected, scenario: at }] of changed.entries()) {
        const before = unchanged[i]?.selected
        if (!before) continue
        if (!selected) {
          const { merchantId, category } = at.merchant
          const missing: SettlementCondition = {
            kind: 'unavailable',
            cardId: before.cardId,
            evidence: { merchantId, category },
          }
          conditions.set(JSON.stringify(missing), missing)
          continue
        }
        if (
          before.cardId === selected.cardId &&
          Math.abs(before.effectiveReturnPct - selected.effectiveReturnPct) <=
            EPSILON
        )
          continue
        const condition = variant.condition(selected, before, at)
        if (condition) conditions.set(JSON.stringify(condition), condition)
      }
    }
    return results
  }
  visit(base, 0)
  return [...conditions.values()]
}

// The resolver owns the cutoff. A category change is monotone in the
// amount, so find the first qualifying cent without duplicating its rule.
function categoryMinimum(catalog: Catalog, merchant: MerchantResolution) {
  const changes = (cents: number) =>
    byAmount(catalog, merchant, cents / 100).category !== merchant.category
  let low = 0
  let high = Number.MAX_SAFE_INTEGER
  if (!changes(high)) return null
  while (high - low > 1) {
    const mid = low + Math.floor((high - low) / 2)
    if (changes(mid)) high = mid
    else low = mid
  }
  return high / 100
}

function purchaseScenarios(base: Scenario, axes: Variant[][]) {
  return axes.reduce(
    (scenarios, variants) =>
      scenarios.flatMap((s) => [s, ...variants.map((v) => v.apply(s))]),
    [base],
  )
}

function amountVariants(
  base: Scenario,
  places: Variant[],
  channels: Variant[],
  entries: Entry[],
  options: RecommendOptions,
): Variant[] {
  const { catalog, wallet, merchant, purchase } = base
  if (purchase.amount !== null) return []
  const { date, country } = purchase
  const transition = categoryMinimum(catalog, merchant)
  const minimums = new Set<number>()
  const locations = purchaseScenarios(base, [places, channels])
  for (const held of wallet.cards) {
    const card = catalog.cards.find((c) => c.id === held.id)
    if (!card) continue
    for (const rule of card.rules)
      if (rule.min_amount !== undefined && inEffect(rule, date))
        minimums.add(rule.min_amount)

    for (const { milestone, period, spent, tracked } of milestoneProgress(
      card,
      held,
      date,
    )) {
      if (
        !tracked ||
        period === null ||
        !milestone.points ||
        spent >= milestone.spend
      )
        continue
      const gap = roundCents(milestone.spend - spent)
      const credit = entries.find((e) => e.card.id === card.id)?.credit
      minimums.add(gap)
      if (credit?.checkout && counts(credit) && credit.left)
        minimums.add(roundCents(gap + credit.left))
    }

    if (
      options.credits === false ||
      !card.credits.some((c) => c.min_amount !== undefined)
    )
      continue
    for (const at of locations) {
      const state = creditAt(catalog, card, held, at.merchant, date, country)
      if (state && counts(state) && state.credit.min_amount !== undefined)
        minimums.add(state.credit.min_amount)
    }
  }
  if (transition !== null) minimums.add(transition)
  return [...minimums].map((amount) => ({
    apply: (s) => ({
      ...s,
      merchant: byAmount(catalog, s.merchant, amount),
      purchase: { ...s.purchase, amount },
    }),
    condition: ({ cardId }, _, s) => ({
      kind: 'amount',
      cardId,
      evidence:
        amount === transition
          ? { amount, category: s.merchant.category }
          : { amount },
    }),
  }))
}

function explicitPump({ catalog, purchase, merchant }: Scenario) {
  const store =
    merchant.merchantId && findMerchant(catalog, merchant.merchantId)
  if (!store) return false
  // A slash can introduce an app order. Merchant normalization drops URL paths.
  const words = normalizeMerchantName(purchase.merchant.replaceAll('/', ' '))
  const pump =
    /^(?:(?:pay(?:ing)? )?at (?:the )?)?(?:(?:gas|fuel) )?pumps?(?: ?\d+)?$/
  return [store.name, ...store.aliases].some((name) => {
    const prefix = normalizeMerchantName(name) + ' '
    return words.startsWith(prefix) && pump.test(words.slice(prefix.length))
  })
}

function purchaseVariants(
  base: Scenario,
  alternatives: Alternative[],
  entries: Entry[],
  options: RecommendOptions,
) {
  const { catalog, merchant, purchase } = base
  const places: Variant[] = alternatives.map(({ merchant: at, assumed }) => ({
    apply: (s) => ({ ...s, merchant: at }),
    condition: ({ cardId, effectiveReturnPct }) => ({
      kind: 'booking',
      cardId,
      evidence: { merchantId: at.merchantId, assumed, effectiveReturnPct },
    }),
  }))
  for (const category of merchant.ambiguity?.mayCodeAs ?? [])
    places.push({
      apply: (s) => ({
        ...s,
        merchant: {
          ...merchant,
          category,
          likelyMcc: singleMcc(catalog, category),
          ambiguity: null,
        },
      }),
      condition: ({ cardId, effectiveReturnPct }) => ({
        kind: 'coding',
        cardId,
        evidence: { category, effectiveReturnPct },
      }),
    })

  const channels: Variant[] = []
  const assumedStore =
    merchant.channel === 'in_store' &&
    merchant.merchantId !== null &&
    findMerchant(catalog, merchant.merchantId)?.online !== undefined
  const atPump =
    (merchant.category === 'gas' || merchant.category.startsWith('gas.')) &&
    (merchant.channel === 'in_store' ||
      !merchant.ambiguity ||
      explicitPump(base)) &&
    merchant.channel !== 'online' &&
    purchase.payment !== 'paypal' &&
    !assumedStore
  if (
    !purchase.channel &&
    (assumedStore || (!merchant.channel && purchase.payment !== 'paypal'))
  )
    for (const channel of ['online', 'in_store'] as const) {
      if (merchant.channel === channel || (atPump && channel === 'online'))
        continue
      channels.push({
        apply: (s) => {
          if (
            s.merchant.channel === 'online' ||
            (s.purchase.payment === 'paypal' && !assumedStore)
          )
            return s
          const at = s.merchant.merchantId
            ? resolveMerchantById(catalog, s.merchant.merchantId, channel)
            : null
          // Alternate coding overrides the channel's category, not its networks.
          const coded =
            merchant.ambiguity &&
            s.merchant.ambiguity === null &&
            merchant.merchantId === s.merchant.merchantId
          return {
            ...s,
            merchant: {
              ...s.merchant,
              channel,
              ...(at && { accepts: at.accepts }),
              ...(at &&
                !coded && { category: at.category, likelyMcc: at.likelyMcc }),
            },
            purchase: { ...s.purchase, channel },
          }
        },
        condition: ({ cardId, effectiveReturnPct }) => ({
          kind: 'channel',
          cardId,
          evidence: { channel, effectiveReturnPct },
        }),
      })
    }
  const amounts = amountVariants(base, places, channels, entries, options)
  const locations = purchaseScenarios(base, [places, channels])
  const candidates = base.wallet.cards.flatMap((held) => {
    const card = catalog.cards.find((c) => c.id === held.id)
    return card &&
      locations.some((at) => usableAt(card, at.merchant, at.purchase.country))
      ? [{ card, held }]
      : []
  })
  const payments: Variant[] = []
  if (!purchase.payment)
    for (const payment of PaymentMethod.options) {
      if ((atPump || purchase.channel === 'in_store') && payment === 'paypal')
        continue
      // Unnamed methods match the original rules. PayPal also implies online.
      if (
        payment !== 'paypal' &&
        !candidates.some(({ card }) =>
          card.rules.some(
            (r) =>
              r.requires?.payment === payment ||
              r.exclude?.payment?.includes(payment),
          ),
        )
      )
        continue
      payments.push({
        apply: (s) => ({ ...s, purchase: { ...s.purchase, payment } }),
        condition: (alt, before) => {
          const rule = candidates
            .find((e) => e.card.id === before.cardId)
            ?.card.rules.find((r) => r.id === before.matchedRule)
          const excluded = rule?.exclude?.payment?.includes(payment)
          return {
            kind: 'payment',
            cardId: alt.cardId,
            evidence: {
              payment,
              affectedCardId: excluded ? before.cardId : alt.cardId,
              ruleId: excluded ? before.matchedRule : alt.matchedRule,
              effectiveReturnPct: alt.effectiveReturnPct,
            },
          }
        },
      })
    }
  return { candidates, purchases: [places, amounts, payments, channels] }
}

function changeCard(
  id: string,
  update: (held: WalletCard) => WalletCard,
): Variant['apply'] {
  return (s) => ({
    ...s,
    wallet: {
      ...s.wallet,
      cards: s.wallet.cards.map((held) =>
        held.id === id ? update(held) : held,
      ),
    },
  })
}

function openValue(wallet: Wallet, currency: string) {
  const saved = wallet.valuations[currency]
  return (
    saved === undefined ||
    (typeof saved !== 'number' &&
      (saved.range !== undefined ||
        (saved.value === undefined && saved.redemption === undefined)))
  )
}

// Even a settled card can gain or lose against the other wallet. Its net
// return and rounded earnings are monotone in the value of its points.
export function comparisonValues(
  catalog: Catalog,
  wallet: Wallet,
  pick: RankedCard,
) {
  const { currency, cardId } = pick
  if (!openValue(wallet, currency)) return []
  const { range } = currencyValuation(catalog, wallet, currency)
  return (range ?? [])
    .filter((value) => value !== pick.centsPerUnit)
    .map((centsPerUnit) => {
      const points = pick.rate * centsPerUnit
      const effectiveReturnPct = points - (pick.foreignFee ?? 0)
      const unpaid = pick.credit?.earnsOnRest ? (pick.credit.dollars ?? 0) : 0
      const earned =
        pick.charged === null
          ? null
          : Math.round(pick.charged * effectiveReturnPct - unpaid * points) /
            100
      const condition: SettlementCondition = {
        kind: 'valuation',
        cardId,
        evidence: { currency, centsPerUnit },
      }
      return { pick: { ...pick, effectiveReturnPct, earned }, condition }
    })
}

function walletVariants(
  candidates: Pick<Entry, 'card' | 'held'>[],
  { catalog, wallet, purchase }: Scenario,
  result: Recommendation,
): Variant[][] {
  const axes: Variant[][] = []
  const { date, country } = purchase
  for (const { cardId, creditId, left } of result.ifEnrolled)
    axes.push([
      {
        apply: changeCard(cardId, (held) => ({
          ...held,
          enrolled: [...(held.enrolled ?? []), creditId],
        })),
        condition: () => ({
          kind: 'enrollment',
          cardId,
          evidence: { creditId, left },
        }),
      },
    ])

  const currencies = new Set<string>()
  for (const { card, held } of candidates) {
    const fee = foreignFeeFor(catalog, card, purchase)
    const valuation = cardValuation(catalog, wallet, card)
    const { id } = card
    if (fee > 0 && card.foreign_transaction_fee === null)
      axes.push([
        {
          apply: (s) => ({
            ...s,
            catalog: {
              ...s.catalog,
              cards: s.catalog.cards.map((c) =>
                c.id === id ? { ...c, foreign_transaction_fee: 0 } : c,
              ),
            },
          }),
          condition: () => ({
            kind: 'foreign-fee',
            cardId: id,
            evidence: { country, assumedFee: fee },
          }),
        },
      ])

    const groups = new Set<string>()
    for (const rule of card.rules) {
      if (
        !rule.requires?.activation ||
        !inEffect(rule, date) ||
        groups.has(rule.id) ||
        isActivated(card, held, rule.id)
      )
        continue
      const group = activationGroup(card, rule.id)
      for (const member of group) groups.add(member)
      axes.push([
        {
          apply: changeCard(id, (c) => ({
            ...c,
            activated: [...c.activated, rule.id],
          })),
          condition: (alt) => {
            const matched =
              card.rules.find(
                (r) => r.id === alt.matchedRule && group.includes(r.id),
              ) ?? rule
            return {
              kind: 'activation',
              cardId: id,
              evidence: {
                ruleId: matched.id,
                activateBy: matched.activate_by ?? null,
              },
            }
          },
        },
      ])
    }

    if (openedOn(held) === null && card.intro_rates.length) {
      const windows = new Set(card.intro_rates.map((intro) => intro.days))
      axes.push(
        [...windows].map((days) => ({
          apply: changeCard(id, (c) => ({
            ...c,
            opened: addDays(date, 1 - days),
          })),
          condition: (alt) => ({
            kind: 'intro',
            cardId: id,
            evidence: { days, returnPct: alt.effectiveReturnPct },
          }),
        })),
      )
    }

    const { currency, range, centsPerUnit } = valuation
    if (
      range &&
      openValue(wallet, currency) &&
      !currencies.has(currency) &&
      wallet.cards.length > 1
    ) {
      currencies.add(currency)
      axes.push(
        range
          .filter((value) => value !== centsPerUnit)
          .map((value) => ({
            apply: (s) => ({
              ...s,
              wallet: {
                ...s.wallet,
                valuations: { ...s.wallet.valuations, [currency]: value },
              },
            }),
            condition: (alt, before) =>
              alt.cardId === before.cardId
                ? null
                : {
                    kind: 'valuation',
                    cardId: alt.cardId,
                    evidence: { currency, centsPerUnit: value },
                  },
          })),
      )
    }
  }
  return axes
}

function choiceVariants(
  { card, held }: Pick<Entry, 'card' | 'held'>,
  date: string,
  scenarios: Scenario[],
): Variant[][] {
  const axes: Variant[][] = []
  const contexts = scenarios
    .filter(({ merchant, purchase }) =>
      usableAt(card, merchant, purchase.country),
    )
    .map(({ catalog, wallet, merchant, purchase }) =>
      purchaseContext(catalog, wallet, merchant, merchant.category, purchase),
    )
  for (const choice of card.choices) {
    const choiceId = choice.id
    const period =
      choice.period === 'until_changed'
        ? (held.chosen?.period ?? '')
        : periodKey(choice.period, date, null)
    const saved =
      held.chosen?.period === period ? held.chosen.picks[choiceId] : undefined
    const confirmed = saved ?? []
    if (confirmed.length >= choice.pick) continue

    // Coverage is a union. Ask the evaluator which options cover each
    // purchase together, without letting a different choice mask this one.
    const all = Object.keys(choice.options)
    const rules = card.rules.filter(
      (r) => r.match.choice === undefined || r.match.choice === choiceId,
    )
    const choiceCard = { ...card, rules }
    const probe = {
      ...held,
      chosen: { period: period ?? '', picks: { [choiceId]: all } },
      activated: [
        ...held.activated,
        ...rules
          .filter((r) => r.match.choice === choiceId && r.requires?.activation)
          .map((r) => r.id),
      ],
    }
    const probes = [probe]
    if (openedOn(held) === null)
      for (const { days } of card.intro_rates)
        probes.push({ ...probe, opened: addDays(date, 1 - days) })
    const coverage = contexts.flatMap((ctx) =>
      probes.map((c) => evaluateCard(choiceCard, c, ctx).best.picks ?? []),
    )
    const signature = (picks: string[]) =>
      coverage.map((matches) => picks.some((p) => matches.includes(p))).join()
    const seen = new Set([signature(saved ?? choice.default ?? [])])
    const options = all.filter((option) => {
      const key = signature([...confirmed, option])
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    axes.push(
      options.map((option) => ({
        apply: changeCard(card.id, (c) => ({
          ...c,
          chosen: {
            period: period ?? '',
            picks: {
              ...(c.chosen?.period === period ? c.chosen.picks : {}),
              [choiceId]: [...confirmed, option],
            },
          },
        })),
        condition: (alt, before, s) => {
          const losesDefault =
            before.cardId === card.id &&
            card.rules.some(
              (r) => r.id === before.matchedRule && r.match.choice === choiceId,
            )
          const intro =
            openedOn(held) === null &&
            s.wallet.cards.some((c) => c.id === card.id && c.opened)
          return {
            kind: 'choice',
            cardId: card.id,
            evidence: {
              choiceId,
              option: losesDefault ? (choice.default?.[0] ?? option) : option,
              intro,
            },
          }
        },
      })),
    )
  }
  return axes
}

export function assessSettlement(
  result: Recommendation,
  {
    catalog,
    wallet,
    purchase,
    options,
    entries,
    given,
    alternatives,
    namesDecide,
    recommend,
    staleAfterDays,
  }: Context,
): AssessedRecommendation {
  const { decision, merchant } = result
  const pick = entries.find((e) => e.card.id === decision?.cardId)
  const conditions: SettlementCondition[] = []
  if (!decision || !pick) return { ...result, settled: false, conditions }
  const cardId = pick.card.id
  const { date, amount } = purchase
  const checked = cardChecked(pick.card, catalog).day
  const { rule, cap, afterCap, rate } = pick.evaluation.best
  const confidence = given.confidence === 'low' ? 'low' : decision.confidence
  if (
    confidence === 'low' ||
    namesDecide ||
    merchant.source === 'caller' ||
    merchant.inference ||
    rule?.unverified !== undefined ||
    daysBetween(checked, date) > staleAfterDays
  ) {
    conditions.push({
      kind: 'confidence',
      cardId,
      evidence: {
        confidence,
        source: given.source,
        checked,
        ruleId: rule?.id ?? null,
      },
    })
  }
  if (
    isTaxPayment(merchant.category) ||
    billerFeeText(catalog, merchant.category) !== null
  )
    conditions.push({
      kind: 'processor',
      cardId,
      evidence: { category: merchant.category },
    })

  if (cap && afterCap !== null && rate > afterCap + EPSILON) {
    if (pick.held.cap_usage[cap.key]?.period !== cap.period)
      conditions.push({ kind: 'cap', cardId, evidence: cap })
    else if (amount === null)
      conditions.push({ kind: 'amount', cardId, evidence: cap })
  }

  if (
    !options.travelSites &&
    (!merchant.merchantId ||
      findMerchant(catalog, merchant.merchantId)?.kind !== 'portal')
  )
    alternatives = []
  if (merchant.bookedThrough?.brand) {
    const brand = [
      ...catalog.merchants.overrides,
      ...catalog.merchants.seed,
    ].find(
      (m) => m.name === merchant.bookedThrough?.brand && m.kind === undefined,
    )
    // An airline can bill the ticket itself even when a site sold it.
    const direct =
      brand?.category === 'travel.flights' &&
      resolveMerchantById(catalog, brand.id, purchase.channel)
    if (direct) alternatives.push({ merchant: direct, assumed: false })
  }
  if (
    options.travelSites &&
    !pick.through &&
    purchase.country === 'US' &&
    !merchant.bookedThrough &&
    (merchant.source === 'category' ||
      (merchant.merchantId &&
        merchant.category !== 'travel' &&
        !findMerchant(catalog, merchant.merchantId)?.kind))
  ) {
    for (const { merchant: site } of siteBookings(catalog, merchant.category)) {
      const via = resolveMerchantById(catalog, site.id, purchase.channel)
      if (via)
        alternatives.push({
          merchant: { ...via, bookedVia: [] },
          assumed: false,
        })
    }
  }
  const base = { catalog, wallet, merchant, purchase }
  const { purchases, candidates } = purchaseVariants(
    base,
    alternatives,
    entries,
    options,
  )
  const dimensions = [...purchases, ...walletVariants(candidates, base, result)]
  if (scenarioCount(dimensions) <= MAX_SCENARIOS) {
    const scenarios = purchaseScenarios(base, purchases)
    for (const { card, held } of candidates) {
      if (card.choices.length)
        dimensions.push(...choiceVariants({ card, held }, date, scenarios))
    }
  }
  const selected = result.ranked.find((row) => row.cardId === cardId)
  if (!selected) return { ...result, settled: false, conditions }
  conditions.push(
    ...jointConditions(base, selected, dimensions, (s) => {
      const other = recommend(s.catalog, s.wallet, s.purchase, s.merchant, {
        ...options,
        checkSettled: false,
      })
      return other.ranked.find((row) => row.cardId === other.decision?.cardId)
    }),
  )

  for (const { card, held } of candidates) {
    const id = card.id
    if (card === pick.card && pick.through)
      conditions.push({
        kind: 'booking',
        cardId: id,
        evidence: {
          merchantId: pick.through.merchant.id,
          assumed: false,
          effectiveReturnPct: pick.rateReturnPct,
        },
      })
    const gap = rotationGap(card, date)
    if (gap) {
      for (const c of card.caps) {
        if (!c.rotating) continue
        const { period, spent } = capUsed(c, c.id, held, date)
        if (period === gap && spent < c.amount)
          conditions.push({
            kind: 'rotation',
            cardId: id,
            evidence: { period, key: c.id },
          })
      }
    }
  }
  return { ...result, settled: conditions.length === 0, conditions }
}
