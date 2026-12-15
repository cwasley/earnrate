import { byAmount, resolveMerchantById } from '../merchants/resolve.ts'
import { PaymentMethod } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { cardChecked } from './checked.ts'
import { EPSILON } from './compare.ts'
import {
  activationGroup,
  capUsed,
  isActivated,
  evaluateCard,
  purchaseContext,
  singleMcc,
  unpickedUpgrade,
  type CapState,
} from './evaluate.ts'
import { openedOn } from './intro.ts'
import { addDays, daysBetween, inEffect, periodKey } from './periods.ts'
import type {
  RecommendationEntry as Entry,
  recommend,
  RecommendOptions,
} from './recommend.ts'
import { rotationGap } from './rotation.ts'
import { isTaxPayment } from './tax-payments.ts'
import { billerFeeText } from './text.ts'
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
  | Condition<'amount', { amount: number } | { category: string } | CapState>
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
  recommend: typeof recommend
  staleAfterDays: number
}

// Even a one-card wallet can switch payer when its pick earns another rate.
function changes(pick: Entry, alt: RankedCard) {
  return (
    alt.cardId !== pick.card.id ||
    Math.abs(alt.effectiveReturnPct - pick.rateReturnPct) > EPSILON
  )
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

function jointConditions(
  base: Scenario,
  pick: RankedCard,
  dimensions: Variant[][],
  rerank: (scenario: Scenario) => RankedCard | undefined,
): SettlementCondition[] {
  const axes = dimensions.filter((variants) => variants.length)
  const count = axes.reduce((n, variants) => n * (1 + variants.length), 1)
  if (count > MAX_SCENARIOS)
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

function purchaseVariants(
  { catalog, merchant, purchase }: Scenario,
  alternatives: Alternative[],
  entries: Entry[],
): Variant[][] {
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

  const amounts: Variant[] = []
  if (purchase.amount === null) {
    const larger = byAmount(catalog, merchant, Number.MAX_SAFE_INTEGER)
    if (larger.category !== merchant.category)
      amounts.push({
        apply: (s) => ({
          ...s,
          merchant: byAmount(catalog, s.merchant, Number.MAX_SAFE_INTEGER),
        }),
        condition: ({ cardId }) => ({
          kind: 'amount',
          cardId,
          evidence: { category: larger.category },
        }),
      })
    const minimums = new Set(
      entries.flatMap(({ card }) =>
        card.rules.flatMap((r) => r.min_amount ?? []),
      ),
    )
    for (const amount of minimums)
      amounts.push({
        apply: (s) => ({ ...s, purchase: { ...s.purchase, amount } }),
        condition: ({ cardId }) => ({
          kind: 'amount',
          cardId,
          evidence: { amount },
        }),
      })
  }

  const payments: Variant[] = []
  if (!purchase.payment)
    for (const payment of PaymentMethod.options) {
      // Unnamed methods match the original rules. PayPal also implies online.
      if (
        payment !== 'paypal' &&
        !entries.some(({ card }) =>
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
          const rule = entries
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
  const channels: Variant[] = []
  if (!purchase.channel && !merchant.channel && purchase.payment !== 'paypal')
    for (const channel of ['online', 'in_store'] as const)
      channels.push({
        apply: (s) =>
          s.merchant.channel || s.purchase.payment === 'paypal'
            ? s
            : {
                ...s,
                merchant: { ...s.merchant, channel },
                purchase: { ...s.purchase, channel },
              },
        condition: ({ cardId, effectiveReturnPct }) => ({
          kind: 'channel',
          cardId,
          evidence: { channel, effectiveReturnPct },
        }),
      })
  return [places, amounts, payments, channels]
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

function walletVariants(
  entries: Entry[],
  { wallet, purchase }: Scenario,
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
  for (const { card, held, valuation, fee } of entries) {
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
    const saved = wallet.valuations[currency]
    if (
      range &&
      (saved === undefined || (typeof saved !== 'number' && saved.range)) &&
      !currencies.has(currency) &&
      entries.some((e) => e.valuation.currency !== currency)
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

function choiceConditions(
  entry: Entry,
  pick: Entry,
  catalog: Catalog,
  wallet: Wallet,
  merchant: MerchantResolution,
  purchase: Purchase,
  withCard: (held: WalletCard) => RankedCard | undefined,
) {
  const { card, held, evaluation } = entry
  const { id } = card
  const { date } = purchase
  const conditions: SettlementCondition[] = []
  const explicit = {
    ...card,
    choices: card.choices.map((c) => ({ ...c, default: undefined })),
  }
  const ctx = purchaseContext(
    catalog,
    wallet,
    merchant,
    merchant.category,
    purchase,
  )
  const { best } = evaluateCard(explicit, held, ctx)
  const defaultChoice = evaluation.best.rule?.match.choice
  if (
    entry === pick &&
    defaultChoice &&
    best.rate < evaluation.best.rate - EPSILON
  ) {
    const option = evaluation.best.picks?.[0]
    if (option)
      conditions.push({
        kind: 'choice',
        cardId: id,
        evidence: { choiceId: defaultChoice, option, intro: false },
      })
  }
  const intro = card.intro_rates.length > 0 && openedOn(held) === null
  const possible = intro ? { ...held, opened: date } : held
  const upgrade = unpickedUpgrade(explicit, possible, ctx, evaluation.best.rate)
  if (upgrade) {
    const { choice, option } = upgrade
    const period =
      choice.period === 'until_changed'
        ? (held.chosen?.period ?? '')
        : periodKey(choice.period, date, null)
    const alt = withCard({
      ...possible,
      chosen: {
        period: period ?? '',
        picks: {
          ...(held.chosen?.period === period ? held.chosen.picks : {}),
          [choice.id]: [option],
        },
      },
    })
    if (alt?.cardId === id && changes(pick, alt))
      conditions.push({
        kind: 'choice',
        cardId: id,
        evidence: { choiceId: choice.id, option, intro },
      })
  }

  return conditions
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

  const rerank = (
    at = merchant,
    charge = purchase,
    held = wallet,
    data = catalog,
  ) => {
    const other = recommend(data, held, charge, at, {
      ...options,
      checkSettled: false,
    })
    return other.ranked.find((row) => row.cardId === other.decision?.cardId)
  }
  const withCard = (held: WalletCard) =>
    rerank(merchant, purchase, {
      ...wallet,
      cards: wallet.cards.map((c) => (c.id === held.id ? held : c)),
    })
  if (merchant.bookedThrough?.brand) {
    const brand = [
      ...catalog.merchants.overrides,
      ...catalog.merchants.seed,
    ].find(
      (m) => m.name === merchant.bookedThrough?.brand && m.kind === undefined,
    )
    const direct =
      brand && resolveMerchantById(catalog, brand.id, purchase.channel)
    if (direct) alternatives.push({ merchant: direct, assumed: false })
  }
  for (const entry of entries) {
    const site = entry.siteOption?.booking.merchant
    if (!site) continue
    const via = resolveMerchantById(catalog, site.id, purchase.channel)
    if (via) alternatives.push({ merchant: via, assumed: false })
  }
  const base = { catalog, wallet, merchant, purchase }
  const dimensions = [
    ...purchaseVariants(base, alternatives, entries),
    ...walletVariants(entries, base, result),
  ]
  const selected = result.ranked.find((row) => row.cardId === cardId)
  if (!selected) return { ...result, settled: false, conditions }
  conditions.push(
    ...jointConditions(base, selected, dimensions, (s) =>
      rerank(s.merchant, s.purchase, s.wallet, s.catalog),
    ),
  )

  for (const entry of entries) {
    const { card, held, through } = entry
    const id = card.id
    if (entry === pick && through)
      conditions.push({
        kind: 'booking',
        cardId: id,
        evidence: {
          merchantId: through.merchant.id,
          assumed: false,
          effectiveReturnPct: entry.rateReturnPct,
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
    if (card.choices.length)
      conditions.push(
        ...choiceConditions(
          entry,
          pick,
          catalog,
          wallet,
          merchant,
          purchase,
          withCard,
        ),
      )
  }
  return { ...result, settled: conditions.length === 0, conditions }
}
