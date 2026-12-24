import { byAmount } from '../merchants/resolve.ts'
import type { PaymentMethod } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { IsoDate } from '../schema/common.ts'
import type { Wallet } from '../schema/wallet.ts'
import { checkoutChannel } from './checkout-channel.ts'
import { HALF_CENT } from './compare.ts'
import { periodKey } from './periods.ts'
import { placedPurchase, recommend } from './recommend.ts'
import { bookPurchase, creditBookings, type BookedPurchase } from './record.ts'
import type { Channel, MerchantResolution } from './types.ts'

type PersonalPurchase = {
  cardId: string
  merchant: MerchantResolution
  amount: number
  day: string
  quality: 'known' | 'guess' | 'unknown'
}

type Booking = PersonalPurchase & {
  event: 'personal'
  before: Wallet
  booked: BookedPurchase
  amountKind: 'gross' | 'net'
  date: string
  country: string
  payment: PaymentMethod | null
  channel?: Channel | null
}

export type TallyInput =
  | Booking
  | (PersonalPurchase & { event: 'history'; amountKind: 'net' })
  | {
      event:
        | 'failed'
        | 'unassigned'
        | 'undone'
        | 'hypothetical'
        | 'partner'
        | 'unconfirmed-watch'
    }

export type PurchaseTally = {
  cardId: string
  day: string
  kind: string
  spentCents: number
  earnedCents: number | null
  bestCents: number | null
  bestCardId: string | null
  skip: 'credit' | 'bonus' | 'guess' | 'unknown' | null
  credits: Record<string, number>
  // Subscription claims share one allowance in foldTotals. Wallet usage omits them.
  subscription?: {
    creditId: string
    period: string
    limitCents: number
    endMonth?: string
  }
}

const cents = (dollars: number) => Math.round(dollars * 100)

function purchaseKind(
  catalog: Catalog,
  { quality, merchant, amount }: PersonalPurchase,
) {
  if (quality === 'unknown' || merchant.source === 'none') return 'unknown'
  if (merchant.merchantId === 'amazon') return 'row:online-store'
  const { category } = byAmount(catalog, merchant, amount)
  return catalog.categories.some((c) => c.id === category)
    ? category
    : 'unknown'
}

function appliedBenefits(
  catalog: Catalog,
  input: Booking,
  merchant: MerchantResolution,
  country: string,
) {
  const { before, cardId, date, amount } = input
  const purchase = {
    cardId,
    merchant: merchant.input,
    amount,
    date,
    channel: merchant.channel,
  }
  // A checkout credit in the wrong country can also erase welcome bonus progress.
  const booked =
    country === input.country && merchant === input.merchant
      ? input.booked
      : bookPurchase(catalog, before, purchase, merchant, country)
  // bookPurchase applies credits before dropping stale counters. A net
  // amount can reproduce a statement credit but cannot price checkout.
  const all = booked.stale.some((s) => s.kind === 'credit')
    ? creditBookings(catalog, before, purchase, merchant, country)
    : booked.credits
  const netCheckout =
    input.amountKind === 'net' && all.some((credit) => credit.checkout)
  return {
    credits: netCheckout ? booked.credits : all,
    progress: booked.bonus,
    netCheckout,
  }
}

export function purchaseTally(
  catalog: Catalog,
  input: TallyInput,
): PurchaseTally | null {
  if (input.event !== 'personal' && input.event !== 'history') return null
  const { cardId, day, amount } = input
  const merchant =
    input.event === 'personal'
      ? checkoutChannel(
          catalog,
          { channel: input.channel ?? null, payment: input.payment },
          input.merchant,
        ).merchant
      : input.merchant
  const spentCents = cents(amount)
  const card = catalog.cards.find((c) => c.id === cardId)
  if (
    !Number.isSafeInteger(spentCents) ||
    spentCents <= 0 ||
    merchant.input.trim() === '' ||
    !IsoDate.safeParse(day).success ||
    !card
  )
    return null

  const kind = purchaseKind(catalog, { ...input, merchant })
  const tally: PurchaseTally = {
    cardId,
    day,
    kind,
    spentCents,
    earnedCents: null,
    bestCents: null,
    bestCardId: null,
    skip: 'unknown',
    credits: {},
  }
  if (input.event === 'history') return tally
  const { before, date, country, payment } = placedPurchase(input, merchant)
  const held = before.cards.find((c) => c.id === cardId)
  if (!held) return null

  const { credits, progress, netCheckout } = appliedBenefits(
    catalog,
    input,
    merchant,
    country,
  )
  for (const credit of credits) {
    const used = cents(credit.after - credit.before)
    tally.credits[credit.cardId] = (tally.credits[credit.cardId] ?? 0) + used
    if (input.amountKind === 'gross' && credit.checkout)
      tally.spentCents -= used
  }

  if (tally.spentCents === 0)
    return { ...tally, earnedCents: 0, bestCents: 0, skip: 'credit' }

  const afterCheckout = netCheckout || tally.spentCents < spentCents
  const { ranked, decision, bonus } = recommend(
    catalog,
    before,
    {
      merchant: merchant.input,
      amount: tally.spentCents / 100,
      channel: merchant.channel,
      date,
      country,
      payment,
    },
    merchant,
    { credits: !afterCheckout, today: date, zeroPick: true },
  )
  const own = ranked.find((r) => r.cardId === cardId)
  if (own?.earned == null) return tally
  const best = ranked.find((r) => r.cardId === decision?.cardId)
  const back = own.credit?.dollars ?? 0
  const credit = own.credit
  if (credit && back > 0 && !credit.checkout) {
    tally.credits[cardId] ??= cents(back)
    if (card.credits.some((c) => c.id === credit.id && c.subscription)) {
      const period = periodKey(credit.period, date, held.anniversary ?? null)
      if (period)
        tally.subscription = {
          creditId: credit.id,
          period,
          limitCents: cents(credit.periodAmount),
          ...(credit.period === 'cardmember_year' && credit.until
            ? { endMonth: credit.until.slice(0, 7) }
            : {}),
        }
    }
  }
  tally.earnedCents = cents(own.earned)
  tally.bestCents = tally.earnedCents
  if (afterCheckout || back > 0 || (best?.credit?.dollars ?? 0) > 0)
    tally.skip = 'credit'
  else if (progress || bonus || own.milestoneBonus || best?.milestoneBonus)
    tally.skip = 'bonus'
  else if (kind === 'unknown' || best?.earned == null) tally.skip = 'unknown'
  else if (input.quality === 'guess' || merchant.source === 'llm')
    tally.skip = 'guess'
  else {
    tally.skip = null
    tally.bestCardId = best.cardId
    if (best.earned - own.earned >= HALF_CENT)
      tally.bestCents = cents(best.earned)
  }
  return tally
}
