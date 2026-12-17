import { findMerchant, resolveMerchantById } from '../merchants/resolve.ts'
import type { Catalog } from '../schema/catalog.ts'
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
