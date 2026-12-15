import { byAmount, resolveMerchantById } from '../merchants/resolve.ts'
import { type Card, PaymentMethod } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { cardChecked } from './checked.ts'
import { EPSILON } from './compare.ts'
import {
  capUsed,
  evaluateCard,
  purchaseContext,
  unpickedUpgrade,
  type CapState,
} from './evaluate.ts'
import { openedOn } from './intro.ts'
import { daysBetween, periodKey } from './periods.ts'
import type {
  RecommendationEntry as Entry,
  recommend,
  RecommendOptions,
} from './recommend.ts'
import { rotationGap } from './rotation.ts'
import { isTaxPayment } from './tax-payments.ts'
import { billerFeeText } from './text.ts'
import type {
  Confidence,
  MerchantResolution,
  Purchase,
  Recommendation,
  RankedCard,
} from './types.ts'

export type Alternative = { alt: Entry | undefined } & (
  | { kind: 'coding'; category: string }
  | { kind: 'booking'; merchantId: string | null; assumed: boolean }
)

type Condition<K, E> = { kind: K; cardId: string; evidence: E }

export type SettlementCondition =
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

  for (const other of alternatives) {
    const { alt } = other
    const top = entries[0]
    if (
      !alt ||
      !top ||
      (top.card.id === alt.card.id &&
        Math.abs(top.effectiveReturnPct - alt.effectiveReturnPct) <= EPSILON)
    )
      continue
    const effectiveReturnPct = alt.rateReturnPct
    if (other.kind === 'coding')
      conditions.push({
        kind: 'coding',
        cardId: alt.card.id,
        evidence: { category: other.category, effectiveReturnPct },
      })
    else
      conditions.push({
        kind: 'booking',
        cardId: alt.card.id,
        evidence: {
          merchantId: other.merchantId,
          assumed: other.assumed,
          effectiveReturnPct,
        },
      })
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
  const withFee = (card: Card) =>
    rerank(merchant, purchase, wallet, {
      ...catalog,
      cards: catalog.cards.map((c) => (c.id === card.id ? card : c)),
    })

  for (const { cardId, creditId, left } of result.ifEnrolled) {
    const held = wallet.cards.find((c) => c.id === cardId)
    if (!held) continue
    const leads =
      withCard({ ...held, enrolled: [...(held.enrolled ?? []), creditId] })
        ?.cardId === cardId
    if (leads)
      conditions.push({
        kind: 'enrollment',
        cardId,
        evidence: { creditId, left },
      })
  }

  if (merchant.bookedThrough?.brand) {
    const brand = [
      ...catalog.merchants.overrides,
      ...catalog.merchants.seed,
    ].find(
      (m) => m.name === merchant.bookedThrough?.brand && m.kind === undefined,
    )
    const direct =
      brand && resolveMerchantById(catalog, brand.id, purchase.channel)
    const alt = direct && rerank(direct)
    if (alt && changes(pick, alt))
      conditions.push({
        kind: 'booking',
        cardId: alt.cardId,
        evidence: {
          merchantId: brand.id,
          assumed: false,
          effectiveReturnPct: alt.effectiveReturnPct,
        },
      })
  }
  if (!purchase.payment) {
    // A method can imply a channel even when no rule names that method.
    for (const payment of PaymentMethod.options) {
      const alt = rerank(merchant, { ...purchase, payment })
      if (!alt || !changes(pick, alt)) continue
      const excluded = rule && rule.exclude?.payment?.includes(payment)
      conditions.push({
        kind: 'payment',
        cardId: alt.cardId,
        evidence: {
          payment,
          affectedCardId: excluded ? cardId : alt.cardId,
          ruleId: excluded ? rule.id : alt.matchedRule,
          effectiveReturnPct: alt.effectiveReturnPct,
        },
      })
    }
  }
  if (amount === null) {
    const larger = byAmount(catalog, merchant, Number.MAX_SAFE_INTEGER)
    if (larger.category !== merchant.category) {
      const alt = rerank(larger)
      if (alt && changes(pick, alt))
        conditions.push({
          kind: 'amount',
          cardId: alt.cardId,
          evidence: { category: larger.category },
        })
    }
    const amounts = new Set(
      entries.flatMap((e) => (e.ifLarger ? [e.ifLarger.amount] : [])),
    )
    for (const amount of amounts) {
      const alt = rerank(byAmount(catalog, merchant, amount), {
        ...purchase,
        amount,
      })
      if (alt && changes(pick, alt))
        conditions.push({
          kind: 'amount',
          cardId: alt.cardId,
          evidence: { amount },
        })
    }
  }

  for (const entry of entries) {
    const {
      card,
      held,
      evaluation,
      valuation,
      ifNew,
      fee,
      through,
      siteOption,
    } = entry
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
    if (siteOption && siteOption.returnPct > pick.effectiveReturnPct + EPSILON)
      conditions.push({
        kind: 'booking',
        cardId: id,
        evidence: {
          merchantId: siteOption.booking.merchant.id,
          assumed: false,
          effectiveReturnPct: siteOption.returnPct,
        },
      })

    if (fee > 0 && card.foreign_transaction_fee === null) {
      const alt = withFee({ ...card, foreign_transaction_fee: 0 })
      if (alt?.cardId === id)
        conditions.push({
          kind: 'foreign-fee',
          cardId: id,
          evidence: { country: purchase.country, assumedFee: fee },
        })
    }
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
    for (const r of evaluation.needsActivation) {
      const alt = withCard({ ...held, activated: [...held.activated, r.id] })
      if (alt?.cardId === id && changes(pick, alt))
        conditions.push({
          kind: 'activation',
          cardId: id,
          evidence: { ruleId: r.id, activateBy: r.activate_by ?? null },
        })
    }
    if (ifNew) {
      const alt = withCard({ ...held, opened: date })
      if (alt?.cardId === id && changes(pick, alt))
        conditions.push({
          kind: 'intro',
          cardId: id,
          evidence: { days: ifNew.days, returnPct: ifNew.returnPct },
        })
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

    if (
      valuation.range &&
      entries.some((e) => e.valuation.currency !== valuation.currency)
    ) {
      const { currency, range } = valuation
      const centsPerUnit = entry === pick ? range[0] : range[1]
      const alt = rerank(merchant, purchase, {
        ...wallet,
        valuations: { ...wallet.valuations, [currency]: centsPerUnit },
      })
      if (alt && alt.cardId !== cardId && (entry === pick || alt.cardId === id))
        conditions.push({
          kind: 'valuation',
          cardId: alt.cardId,
          evidence: { currency, centsPerUnit },
        })
    }
  }
  return { ...result, settled: conditions.length === 0, conditions }
}
