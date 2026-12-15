import { byAmount } from '../merchants/resolve.ts'
import type { PaymentMethod } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { IsoDate } from '../schema/common.ts'
import type { Wallet } from '../schema/wallet.ts'
import { EPSILON, HALF_CENT } from './compare.ts'
import { creditAt, creditDollars, tracksUse } from './credits.ts'
import { placedPurchase, recommend } from './recommend.ts'
import { bookPurchase, creditBookings, type BookedPurchase } from './record.ts'
import type { MerchantResolution } from './types.ts'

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

function appliedBenefits(catalog: Catalog, input: Booking, country: string) {
  const { before, merchant, cardId, date, amount } = input
  const purchase = {
    cardId,
    merchant: merchant.input,
    amount,
    date,
    channel: merchant.channel,
  }
  // A checkout credit in the wrong country can also erase welcome bonus progress.
  const booked =
    country === input.country
      ? input.booked
      : bookPurchase(catalog, before, purchase, merchant, country)
  const { credits, bonus } = booked
  if (!booked.stale.some((s) => s.kind === 'credit'))
    return { credits, bonus, staleCheckout: false }

  // bookPurchase applies credits before dropping stale counters. A net
  // amount can reproduce a statement credit but cannot price checkout.
  const all = creditBookings(catalog, before, purchase, merchant, country)
  const staleCheckout =
    input.amountKind === 'net' && all.some((credit) => credit.checkout)
  return { credits: staleCheckout ? credits : all, bonus, staleCheckout }
}

export function purchaseTally(
  catalog: Catalog,
  input: TallyInput,
): PurchaseTally | null {
  if (input.event !== 'personal' && input.event !== 'history') return null
  const { cardId, day, merchant, amount } = input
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

  const kind = purchaseKind(catalog, input)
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

  const paying = creditAt(catalog, card, held, merchant, date, country)
  if (paying && !tracksUse(paying.credit)) {
    const back = creditDollars(paying, amount) ?? 0
    if (back > 0) tally.credits[cardId] = cents(back)
  }
  const { credits, bonus, staleCheckout } = appliedBenefits(
    catalog,
    input,
    country,
  )
  for (const credit of credits) {
    const used = cents(credit.after - credit.before)
    tally.credits[credit.cardId] = (tally.credits[credit.cardId] ?? 0) + used
    if (input.amountKind === 'gross' && credit.checkout)
      tally.spentCents -= used
  }

  const { ranked, noneSpendable } = recommend(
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
    { credits: false, today: date },
  )
  const own = ranked.find((r) => r.cardId === cardId)
  if (own?.earned == null) return tally
  tally.earnedCents = cents(own.earned)
  tally.bestCents = tally.earnedCents
  if (Object.keys(tally.credits).length > 0 || staleCheckout)
    tally.skip = 'credit'
  else if (bonus !== null || own.milestoneBonus !== null) tally.skip = 'bonus'
  else if (kind === 'unknown' || noneSpendable) tally.skip = 'unknown'
  else if (input.quality === 'guess' || merchant.source === 'llm')
    tally.skip = 'guess'
  else {
    const best = ranked.reduce((top, row) =>
      row.effectiveReturnPct > top.effectiveReturnPct + EPSILON ? row : top,
    )
    if (best.earned === null) return tally
    tally.skip = null
    tally.bestCardId = best.cardId
    if (best.earned - own.earned >= HALF_CENT)
      tally.bestCents = cents(best.earned)
  }
  return tally
}
