import { z } from 'zod'
import { walletProblems } from '../data/integrity.ts'
import {
  byAmount,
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
import { money, PAYMENT_PHRASES, shortCardName } from './text.ts'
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
  condition: string | null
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

function billCondition(
  catalog: Catalog,
  { merchant, purchase }: WhoPaysBill,
  a: WhoPaysRow,
  b: WhoPaysRow,
): string | null {
  if (a.status === 'invalid-bill')
    return 'Check that the merchant, category, amount and date match the bill.'
  if (merchant.confidence === 'low' || merchant.source === 'none')
    return 'Check the merchant and category.'
  if (
    purchase.amount === null &&
    byAmount(catalog, merchant, Number.MAX_SAFE_INTEGER).category !==
      merchant.category
  )
    return 'The amount determines which purchase category applies.'
  if (isTaxPayment(merchant.category))
    return 'Depends on the payment processor fee.'
  if (
    a.pick &&
    b.pick &&
    (a.pick.through?.merchantId !== b.pick.through?.merchantId ||
      a.pick.through?.prepaid !== b.pick.through?.prepaid)
  )
    return 'Choose the same booking for both cards.'
  return null
}

function pickCondition(
  catalog: Catalog,
  purchase: Purchase,
  wallet: Wallet | null,
  row: WhoPaysRow,
): string | null {
  const { recommendation: rec, pick } = row
  if (!wallet || !rec || !pick || pick.brandOnly)
    return 'Both people need a card that works here.'
  const [payment] = rec.ifPaying
  if (payment)
    return `Depends on whether you pay ${PAYMENT_PHRASES[payment.payment]}.`
  if (rec.pickFirst) return rec.pickFirst.text

  const placed = placedPurchase(purchase, rec.merchant)
  for (const ranked of rec.ranked) {
    const card = catalog.cards.find((c) => c.id === ranked.cardId)
    const held = wallet.cards.find((c) => c.id === ranked.cardId)
    if (!card || !held) return 'Check the cards in both wallets.'
    const name =
      ranked.checkoutLabel ?? card.short_name ?? shortCardName(card.name)
    const activation = `Depends on whether the ${name} bonus was activated.`
    if (rec.activateFirst?.cardId === card.id) return activation
    if (
      ranked === pick &&
      isForeign(placed) &&
      card.foreign_transaction_fee === null
    )
      return `Check the foreign transaction fee on ${name}.`

    const unknownIntro = card.intro_rates.length > 0 && openedOn(held) === null
    const threshold =
      placed.amount === null &&
      card.rules.some((r) => r.min_amount !== undefined)
    if (
      !unknownIntro &&
      !threshold &&
      !card.choices.length &&
      !(ranked === pick && ranked.capped) &&
      !ranked.warnings.length
    )
      continue

    const merchant = ranked.through
      ? resolveMerchantById(catalog, ranked.through.merchantId, placed.channel)
      : rec.merchant
    if (!merchant) return 'Check the booking site.'
    const ctx = purchaseContext(
      catalog,
      wallet,
      merchant,
      merchant.category,
      placed,
    )
    const beatsPick = (rate: number) =>
      rate * ranked.centsPerUnit - (ranked.foreignFee ?? 0) >
      pick.effectiveReturnPct + EPSILON

    // unpickedUpgrade skips choices with defaults. Keep only explicit picks.
    const withoutDefaults = card.choices.some((c) => c.default)
      ? {
          ...card,
          choices: card.choices.map((c) => ({ ...c, default: undefined })),
        }
      : card
    const possible = unknownIntro ? { ...held, opened: placed.date } : held
    const { best, needsActivation } = evaluateCard(
      withoutDefaults,
      possible,
      ctx,
    )
    const category = `Depends on the category selected for ${name}.`
    if (ranked === pick) {
      if (best.rate < pick.rate - EPSILON) return category
      const { cap } = best
      if (cap && held.cap_usage[cap.key]?.period !== cap.period)
        return `Check how much of the ${name} bonus cap is left.`
      if (cap && placed.amount === null && cap.remaining > 0)
        return `Depends on whether the bill is over ${money(cap.remaining)}, the amount left under the ${name} cap.`
    }
    if (unknownIntro && beatsPick(best.rate))
      return `Depends on when ${name} was opened.`
    const larger = threshold && amountUpgrade(card, possible, ctx, ranked.rate)
    if (larger && beatsPick(larger.rate))
      return `The rate on ${name} depends on whether the bill is ${money(larger.amount)} or more.`
    if (needsActivation.length) {
      const activated = evaluateCard(
        card,
        {
          ...possible,
          activated: [...held.activated, ...needsActivation.map((r) => r.id)],
        },
        ctx,
      )
      if (beatsPick(activated.best.rate)) return activation
    }
    const upgrade = unpickedUpgrade(withoutDefaults, possible, ctx, best.rate)
    if (upgrade && beatsPick(upgrade.rate))
      return unknownIntro
        ? `Depends on the category selected for ${name} and when it was opened.`
        : category
  }
  return null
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
  const condition =
    billCondition(catalog, bill, a, b) ??
    pickCondition(catalog, bill.purchase, mine, a) ??
    pickCondition(catalog, bill.purchase, theirs, b)
  const verdict =
    a.pick && b.pick && !condition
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
  return {
    rows: [a, b],
    resolutionConfidence,
    confidence,
    condition,
    ...verdict,
  }
}
