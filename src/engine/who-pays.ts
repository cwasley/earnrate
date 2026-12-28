import { z } from 'zod'
import { walletProblems } from '../data/integrity.ts'
import {
  atCountryGiven,
  byAmount,
  findMerchant,
  normalizeMerchantName,
  resolveMerchantById,
  resolvePlace,
  withCallerCategory,
} from '../merchants/resolve.ts'
import { PaymentMethod } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { IsoDate } from '../schema/common.ts'
import { WalletSchema, type Wallet } from '../schema/wallet.ts'
import { checkoutChannel } from './checkout-channel.ts'
import { openedOn } from './intro.ts'
import { placedPurchase } from './recommend.ts'
import type { AssessedRecommendation } from './settled.ts'
import {
  comparisonConditions,
  ordinaryRecommendation,
} from './who-pays-conditions.ts'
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

export type WhoPaysResult = ReturnType<typeof comparisonConditions> & {
  rows: [WhoPaysRow, WhoPaysRow]
  resolutionConfidence: Confidence
}

function validatedWallet(catalog: Catalog, heldOrIds: Local): Wallet | null {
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

  return wallet
}

function project(wallet: Wallet | null): Wallet | null {
  if (!wallet) return null
  return {
    memberships: wallet.memberships,
    valuations: wallet.valuations,
    cards: wallet.cards.map((held) => {
      const opened = openedOn(held)
      const {
        id,
        cap_usage,
        activated,
        chosen,
        next_chosen,
        anniversary,
        checkout_label,
      } = held
      return {
        id,
        cap_usage,
        activated,
        ...(opened && { opened }),
        ...(chosen && { chosen }),
        ...(next_chosen && { next_chosen }),
        ...(anniversary && { anniversary }),
        ...(checkout_label && { checkout_label }),
      }
    }),
  }
}

export function comparisonWallet(
  catalog: Catalog,
  heldOrIds: Local,
): Wallet | null {
  return project(validatedWallet(catalog, heldOrIds))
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
    purchase.channel,
  )
  // Normalization drops punctuation that can change how byAmount reads the input.
  const amount = purchase.amount ?? Number.MAX_SAFE_INTEGER
  return (
    byAmount(catalog, expected, amount).category ===
      byAmount(catalog, merchant, amount).category &&
    normalizeMerchantName(expected.input) ===
      normalizeMerchantName(merchant.input) &&
    expected.merchantId === merchant.merchantId &&
    expected.like?.merchantId === merchant.like?.merchantId &&
    expected.category === merchant.category &&
    expected.source === merchant.source &&
    expected.channel === merchant.channel &&
    expected.channelWords === merchant.channelWords &&
    expected.giftCard?.words === merchant.giftCard?.words &&
    expected.inside?.at === merchant.inside?.at &&
    (expected.place?.abroad === merchant.place?.abroad ||
      atCountryGiven(expected, purchase.country).place === merchant.place) &&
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
  const recommendation = ordinaryRecommendation(catalog, bill, wallet, today)
  const id = recommendation.decision?.cardId
  const pick = recommendation.ranked.find((r) => r.cardId === id) ?? null
  return { owner, status: 'ranked', recommendation, pick }
}

export function whoPays(
  catalog: Catalog,
  bill: WhoPaysBill,
  local: Local,
  otherIds: readonly string[],
  today: string,
): WhoPaysResult {
  const valid = validBill(catalog, bill, today)
  const saved = validatedWallet(catalog, local)
  const mine = project(saved)
  const theirs = Array.isArray(otherIds)
    ? comparisonWallet(catalog, otherIds)
    : null
  const checkout = valid
    ? checkoutChannel(catalog, bill.purchase, bill.merchant)
    : null
  const chargeAt = checkout
    ? {
        ...bill,
        merchant: checkout.merchant,
        purchase: placedPurchase(
          { ...bill.purchase, channel: checkout.channel },
          checkout.merchant,
        ),
      }
    : bill
  const rows: [WhoPaysRow, WhoPaysRow] = [
    rank(catalog, chargeAt, today, 'local', mine, valid),
    rank(catalog, chargeAt, today, 'other', theirs, valid),
  ]
  if (checkout?.assumption)
    for (const { recommendation } of rows)
      recommendation?.assumptions.push(checkout.assumption)
  // A store taken to be in store when it also sells online.
  const id = bill.merchant.merchantId
  const online =
    valid &&
    !checkout?.assumption &&
    id !== null &&
    bill.purchase.channel === null &&
    bill.merchant.channel === 'in_store' &&
    bill.merchant.channelWords === undefined &&
    findMerchant(catalog, id)?.online
      ? resolveMerchantById(catalog, id, 'online')
      : null
  const verdict = comparisonConditions(
    catalog,
    chargeAt,
    {
      local: mine,
      other: theirs,
      saved: Array.isArray(local) ? null : saved,
      today,
      elsewhere: online && {
        ...chargeAt,
        merchant: online,
        purchase: placedPurchase(
          { ...chargeAt.purchase, channel: 'online' },
          online,
        ),
      },
    },
    rows,
  )
  // A side that earns nothing counts as 0% above, but has no card to use.
  const shown = (row: WhoPaysRow): WhoPaysRow =>
    row.recommendation?.noneSpendable ? { ...row, pick: null } : row
  return {
    rows: [shown(rows[0]), shown(rows[1])],
    resolutionConfidence: bill.merchant.confidence,
    ...verdict,
  }
}
