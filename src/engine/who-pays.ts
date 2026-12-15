import { z } from 'zod'
import { walletProblems } from '../data/integrity.ts'
import {
  normalizeMerchantName,
  resolveMerchantById,
  resolvePlace,
  withCallerCategory,
} from '../merchants/resolve.ts'
import { PaymentMethod } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { IsoDate } from '../schema/common.ts'
import { WalletSchema, type Wallet } from '../schema/wallet.ts'
import { EPSILON } from './compare.ts'
import {
  amountUpgrade,
  evaluateCard,
  purchaseContext,
  unpickedUpgrade,
} from './evaluate.ts'
import { openedOn } from './intro.ts'
import { isForeign, placedPurchase, recommend } from './recommend.ts'
import { isTaxPayment } from './tax-payments.ts'
import type {
  Confidence,
  MerchantResolution,
  Purchase,
  RankedCard,
  Recommendation,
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
  recommendation: Recommendation | null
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
  return (
    normalizeMerchantName(expected.input) ===
      normalizeMerchantName(merchant.input) &&
    expected.merchantId === merchant.merchantId &&
    expected.category === merchant.category &&
    expected.source === merchant.source &&
    expected.channel === merchant.channel &&
    expected.place?.abroad === merchant.place?.abroad &&
    expected.likelyMcc === merchant.likelyMcc &&
    expected.accepts?.join() === merchant.accepts?.join() &&
    (expected.confidence === merchant.confidence ||
      merchant.confidence === 'low')
  )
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
      travelSites: bill.travelSites,
      today,
    },
  )
  const id = recommendation.decision?.cardId
  const pick = recommendation.ranked.find((r) => r.cardId === id) ?? null
  return { owner, status: 'ranked', recommendation, pick }
}

function uncertain(
  catalog: Catalog,
  purchase: Purchase,
  wallet: Wallet,
  row: WhoPaysRow,
  opponent: RankedCard,
): boolean {
  const { recommendation: rec, pick } = row
  if (
    !rec ||
    !pick ||
    pick.brandOnly ||
    rec.ifPaying.length ||
    rec.activateFirst
  )
    return true

  const placed = placedPurchase(purchase, rec.merchant)
  for (const ranked of rec.ranked) {
    const card = catalog.cards.find((c) => c.id === ranked.cardId)
    const held = wallet.cards.find((c) => c.id === ranked.cardId)
    if (!card || !held) return true
    const unknownIntro = card.intro_rates.length > 0 && openedOn(held) === null
    if (
      ranked !== pick &&
      !card.choices.length &&
      placed.amount !== null &&
      !unknownIntro
    )
      continue

    const merchant = ranked.through
      ? resolveMerchantById(catalog, ranked.through.merchantId, placed.channel)
      : rec.merchant
    if (!merchant) return true
    const ctx = purchaseContext(
      catalog,
      wallet,
      merchant,
      merchant.category,
      placed,
    )
    const net = (rate: number) =>
      rate * ranked.centsPerUnit - (ranked.foreignFee ?? 0)
    const larger = amountUpgrade(card, held, ctx, ranked.rate)
    const fresh = unknownIntro
      ? evaluateCard(card, { ...held, opened: placed.date }, ctx).best
      : null
    const effectiveReturnPct = net(
      Math.max(larger?.rate ?? ranked.rate, fresh?.rate ?? ranked.rate),
    )
    if (effectiveReturnPct > pick.effectiveReturnPct + EPSILON) {
      const { amount } = placed
      const earned =
        amount === null ? null : Math.round(amount * effectiveReturnPct) / 100
      const possible = { ...ranked, effectiveReturnPct, earned }
      if (
        comparePicks(possible, opponent, amount).outcome !==
        comparePicks(pick, opponent, amount).outcome
      )
        return true
    }

    if (ranked !== pick && !card.choices.length) continue
    // unpickedUpgrade skips choices with defaults. Keep only explicit picks.
    const withoutDefaults = card.choices.some((c) => c.default)
      ? {
          ...card,
          choices: card.choices.map((c) => ({ ...c, default: undefined })),
        }
      : card
    const { best, needsActivation } = evaluateCard(withoutDefaults, held, ctx)
    if (ranked === pick) {
      if (isForeign(placed) && card.foreign_transaction_fee === null)
        return true
      const cap = best.cap
      if (
        (pick.capped &&
          (!cap || held.cap_usage[cap.key]?.period !== cap.period)) ||
        needsActivation.length > 0 ||
        best.rate < pick.rate - EPSILON
      )
        return true
    }
    const upgrade = unpickedUpgrade(withoutDefaults, held, ctx, best.rate)
    if (upgrade && net(upgrade.rate) > pick.effectiveReturnPct + EPSILON)
      return true
  }
  return false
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
  const a = rank(catalog, bill, today, 'local', mine, valid)
  const b = rank(catalog, bill, today, 'other', theirs, valid)
  const resolutionConfidence = bill.merchant.confidence
  const levels = [a, b].map((row) => row.recommendation?.decision?.confidence)
  const verdict =
    mine &&
    theirs &&
    a.pick &&
    b.pick &&
    resolutionConfidence !== 'low' &&
    bill.merchant.source !== 'none' &&
    !isTaxPayment(bill.merchant.category) &&
    a.pick.through?.merchantId === b.pick.through?.merchantId &&
    a.pick.through?.prepaid === b.pick.through?.prepaid &&
    !uncertain(catalog, bill.purchase, mine, a, b.pick) &&
    !uncertain(catalog, bill.purchase, theirs, b, a.pick)
      ? comparePicks(a.pick, b.pick, bill.purchase.amount)
      : undecided
  const confidence = !levels.some(Boolean)
    ? null
    : resolutionConfidence === 'low' || levels.includes('low')
      ? 'low'
      : (a.pick && b.pick && verdict.outcome === 'undecided') ||
          levels.includes('medium')
        ? 'medium'
        : 'high'
  return { rows: [a, b], resolutionConfidence, confidence, ...verdict }
}
