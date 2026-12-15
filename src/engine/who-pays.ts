import { z } from 'zod'
import { walletProblems } from '../data/integrity.ts'
import {
  byAmount,
  findMerchant,
  normalizeMerchantName,
  resolvePlace,
  withCallerCategory,
} from '../merchants/resolve.ts'
import { PaymentMethod } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { IsoDate } from '../schema/common.ts'
import { WalletSchema, type Wallet } from '../schema/wallet.ts'
import { EPSILON } from './compare.ts'
import { openedOn } from './intro.ts'
import { placedPurchase, recommend } from './recommend.ts'
import {
  comparisonValues,
  type AssessedRecommendation,
  type SettlementCondition,
} from './settled.ts'
import type {
  Confidence,
  MerchantResolution,
  Purchase,
  RankedCard,
} from './types.ts'

export type WhoPaysBill = {
  purchase: Purchase
  merchant: MerchantResolution
  travelSites: boolean
}

type Owner = 'local' | 'other'
type Local = Wallet | readonly string[]

export type WhoPaysRow = {
  owner: Owner
  status: 'invalid-bill' | 'invalid' | 'empty' | 'ranked'
  recommendation: AssessedRecommendation | null
  pick: RankedCard | null
}

type Verdict = {
  outcome: Owner | 'either' | 'undecided'
  delta: number | null
}

export type WhoPaysResult = Verdict & {
  rows: [WhoPaysRow, WhoPaysRow]
  confidence: Confidence | null
  resolutionConfidence: Confidence
  conditions: (SettlementCondition & { owner: Owner })[]
}

export function comparisonWallet(
  catalog: Catalog,
  heldOrIds: Local,
): Wallet | null {
  const parsed = WalletSchema.safeParse(
    Array.isArray(heldOrIds)
      ? { cards: heldOrIds.map((id: unknown) => ({ id })) }
      : heldOrIds,
  )
  if (!parsed.success) return null
  const wallet = parsed.data
  if (
    walletProblems(wallet, catalog).length ||
    wallet.memberships.some(
      (id) => !catalog.memberships.some((m) => m.id === id),
    )
  )
    return null

  return {
    memberships: wallet.memberships,
    valuations: wallet.valuations,
    cards: wallet.cards.map((held) => {
      const opened = openedOn(held)
      const { id, cap_usage, activated, chosen, anniversary, checkout_label } =
        held
      return {
        id,
        cap_usage,
        activated,
        ...(opened && { opened }),
        ...(chosen && { chosen }),
        ...(anniversary && { anniversary }),
        ...(checkout_label && { checkout_label }),
      }
    }),
  }
}

const charge = z.object({
  merchant: z.string().trim().min(1),
  date: IsoDate,
  amount: z.number().positive().nullable(),
  country: z.string().regex(/^[A-Z]{2}$/),
  channel: z.enum(['online', 'in_store']).nullable(),
  payment: PaymentMethod.nullish(),
})

function validBill(
  catalog: Catalog,
  { purchase, merchant, travelSites }: WhoPaysBill,
  today: string,
) {
  if (
    !IsoDate.safeParse(today).success ||
    !charge.safeParse(purchase).success ||
    typeof travelSites !== 'boolean' ||
    !catalog.categories.some((c) => c.id === merchant.category) ||
    (purchase.channel !== null && purchase.channel !== merchant.channel)
  )
    return false

  const expected = withCallerCategory(
    resolvePlace(catalog, purchase.merchant, purchase.channel),
    merchant.source === 'caller' || merchant.source === 'category'
      ? merchant.category
      : null,
    catalog,
  )
  // Normalization drops punctuation that can change how byAmount reads the input.
  const amount = purchase.amount ?? Number.MAX_SAFE_INTEGER
  return (
    byAmount(catalog, expected, amount).category ===
      byAmount(catalog, merchant, amount).category &&
    normalizeMerchantName(expected.input) ===
      normalizeMerchantName(merchant.input) &&
    expected.merchantId === merchant.merchantId &&
    expected.category === merchant.category &&
    expected.source === merchant.source &&
    expected.channel === merchant.channel &&
    (expected.channelWords === undefined) ===
      (merchant.channelWords === undefined) &&
    expected.place?.abroad === merchant.place?.abroad &&
    expected.likelyMcc === merchant.likelyMcc &&
    expected.accepts?.join() === merchant.accepts?.join() &&
    Array.isArray(merchant.bookedVia) &&
    expected.bookedVia.length === merchant.bookedVia.length &&
    expected.bookedVia.every((id, i) => id === merchant.bookedVia[i]) &&
    expected.bookedThrough?.site === merchant.bookedThrough?.site &&
    expected.bookedThrough?.brand === merchant.bookedThrough?.brand &&
    expected.bookedThrough?.assumed === merchant.bookedThrough?.assumed &&
    expected.ambiguity?.mayCodeAs.join() ===
      merchant.ambiguity?.mayCodeAs.join() &&
    (expected.confidence === merchant.confidence ||
      merchant.confidence === 'low')
  )
}

function checkout(catalog: Catalog, bill: WhoPaysBill): WhoPaysBill {
  const { merchant } = bill
  const purchase = placedPurchase(bill.purchase, merchant)
  if (
    purchase.payment === 'paypal' &&
    purchase.channel === null &&
    merchant.channel === 'in_store' &&
    merchant.merchantId &&
    findMerchant(catalog, merchant.merchantId)?.online
  ) {
    const online = resolvePlace(catalog, purchase.merchant, 'online')
    return {
      ...bill,
      purchase: { ...purchase, channel: 'online' },
      merchant: { ...online, confidence: merchant.confidence },
    }
  }
  return { ...bill, purchase }
}

function rank(
  catalog: Catalog,
  bill: WhoPaysBill,
  today: string,
  owner: Owner,
  wallet: Wallet | null,
  valid: boolean,
): WhoPaysRow {
  if (!valid || !wallet || !wallet.cards.length)
    return {
      owner,
      status: !valid ? 'invalid-bill' : !wallet ? 'invalid' : 'empty',
      recommendation: null,
      pick: null,
    }
  const recommendation = recommend(
    catalog,
    wallet,
    bill.purchase,
    bill.merchant,
    {
      credits: false,
      checkSettled: true,
      travelSites: bill.travelSites,
      today,
    },
  )
  const id = recommendation.decision?.cardId
  const pick = recommendation.ranked.find((r) => r.cardId === id) ?? null
  return { owner, status: 'ranked', recommendation, pick }
}

const undecided = { outcome: 'undecided', delta: null } as const

function comparePicks(
  a: RankedCard,
  b: RankedCard,
  amount: number | null,
): Verdict {
  const rate = a.effectiveReturnPct - b.effectiveReturnPct
  if (!Number.isFinite(rate)) return undecided
  if (Math.abs(rate) <= EPSILON) return { outcome: 'either', delta: null }
  if (amount === null)
    return { outcome: rate > 0 ? 'local' : 'other', delta: null }
  if (a.earned === null || b.earned === null) return undecided
  const cents = Math.round(a.earned * 100) - Math.round(b.earned * 100)
  if (!Number.isSafeInteger(cents)) return undecided
  if (!cents) return { outcome: 'either', delta: null }
  return {
    outcome: cents > 0 ? 'local' : 'other',
    delta: Math.abs(cents) / 100,
  }
}

export function whoPays(
  catalog: Catalog,
  bill: WhoPaysBill,
  local: Local,
  otherIds: readonly string[],
  today: string,
): WhoPaysResult {
  const valid = validBill(catalog, bill, today)
  const mine = comparisonWallet(catalog, local)
  const theirs = Array.isArray(otherIds)
    ? comparisonWallet(catalog, otherIds)
    : null
  const chargeAt = valid ? checkout(catalog, bill) : bill
  const a = rank(catalog, chargeAt, today, 'local', mine, valid)
  const b = rank(catalog, chargeAt, today, 'other', theirs, valid)
  const resolutionConfidence = bill.merchant.confidence
  const levels = [a, b].map((row) => row.recommendation?.decision?.confidence)
  const conditions = [a, b].flatMap(({ owner, recommendation }) =>
    (recommendation?.conditions ?? []).map((condition) => ({
      owner,
      ...condition,
    })),
  )
  let verdict: Verdict = undecided
  if (
    mine &&
    theirs &&
    a.pick &&
    b.pick &&
    a.recommendation?.settled &&
    b.recommendation?.settled
  ) {
    const { amount } = bill.purchase
    const base = comparePicks(a.pick, b.pick, amount)
    const left = comparisonValues(catalog, mine, a.pick)
    const right = comparisonValues(catalog, theirs, b.pick)
    for (const x of left)
      if (
        [b.pick, ...right.map((y) => y.pick)].some(
          (p) => comparePicks(x.pick, p, amount).outcome !== base.outcome,
        )
      )
        conditions.push({ owner: 'local', ...x.condition })
    for (const y of right)
      if (
        [a.pick, ...left.map((x) => x.pick)].some(
          (p) => comparePicks(p, y.pick, amount).outcome !== base.outcome,
        )
      )
        conditions.push({ owner: 'other', ...y.condition })
    if (!conditions.length) verdict = base
  }
  const confidence = !levels.some(Boolean)
    ? null
    : resolutionConfidence === 'low' || levels.includes('low')
      ? 'low'
      : (a.pick && b.pick && verdict.outcome === 'undecided') ||
          levels.includes('medium')
        ? 'medium'
        : 'high'
  return {
    rows: [a, b],
    resolutionConfidence,
    confidence,
    conditions,
    ...verdict,
  }
}
