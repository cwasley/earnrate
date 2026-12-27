import {
  findMerchant,
  resolveMerchantById,
  resolvePlace,
} from '../merchants/resolve.ts'
import type { Catalog } from '../schema/catalog.ts'
import { EPSILON } from './compare.ts'
import { paymentChannel } from './evaluate.ts'
import type { MerchantResolution, Purchase } from './types.ts'

export const PAYPAL_ONLINE_ASSUMPTION =
  'Assumes an online purchase, since PayPal checkout is online.'

export function checkoutChannel(
  catalog: Catalog,
  purchase: Pick<Purchase, 'channel' | 'payment'>,
  merchant: MerchantResolution,
): {
  channel: Purchase['channel']
  merchant: MerchantResolution
  assumption?: string
} {
  const { channel, payment } = purchase
  if (
    payment !== 'paypal' ||
    channel !== null ||
    merchant.channelWords !== undefined ||
    merchant.channel !== 'in_store' ||
    merchant.merchantId === null ||
    !findMerchant(catalog, merchant.merchantId)?.online
  )
    return { channel, merchant }

  const online = resolveMerchantById(catalog, merchant.merchantId, 'online')
  if (!online) return { channel, merchant }
  const { category, likelyMcc, accepts } = online
  return {
    channel: 'online',
    assumption: PAYPAL_ONLINE_ASSUMPTION,
    merchant: { ...merchant, channel: 'online', category, likelyMcc, accepts },
  }
}

type Answered =
  { cardId: string; effectiveReturnPct: number } | null | undefined

// Whether an order picked up at the store would get another card or rate if
// it counted as online, which no card's terms say. `pick` is the answer
// counted as in store, and `online` gives the one counted as online.
export function pickupUnsure(
  catalog: Catalog,
  asked: Pick<Purchase, 'channel' | 'payment'>,
  merchant: MerchantResolution,
  pick: Answered,
  online: (merchant: MerchantResolution) => Answered,
): boolean {
  if (
    !pick ||
    merchant.pickup === undefined ||
    asked.channel !== null ||
    paymentChannel(merchant.channel, asked.payment ?? null) === 'online'
  )
    return false
  const other = online(resolvePlace(catalog, merchant.input, 'online'))
  return (
    other?.cardId !== pick.cardId ||
    Math.abs(other.effectiveReturnPct - pick.effectiveReturnPct) > EPSILON
  )
}
