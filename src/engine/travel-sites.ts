// Card travel sites (data/travel-sites.yaml): which site bookings an answer
// about a kind of travel can count, and the reminder a pick that earns its
// rate only there carries.
import { findMerchant, merchantFamily } from '../merchants/resolve.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Merchant } from '../schema/merchant.ts'
import type { TravelSite } from '../schema/travel-sites.ts'
import { travelSiteOnly } from './text.ts'

export type SiteBooking = { site: TravelSite; merchant: Merchant }

// The site bookings that book `category`, in the data's order, each with
// its merchant. Only an exact kind: a site that books "travel" counts for a
// question about travel, not for one about campgrounds.
export function siteBookings(
  catalog: Catalog,
  category: string,
): SiteBooking[] {
  return (catalog.travelSites ?? []).flatMap((site) => {
    if (!site.books.includes(category)) return []
    const merchant = findMerchant(catalog, site.merchant)
    return merchant ? [{ site, merchant }] : []
  })
}

// Whether a card rule pays at this booking: it names the booking or the site
// it's a brand of.
export function namedByRule(
  catalog: Catalog,
  merchantIds: readonly string[],
  booking: SiteBooking,
): boolean {
  const family = merchantFamily(catalog, booking.merchant.id)
  return merchantIds.some((id) => family.includes(id))
}

export const isTravelSite = (catalog: Catalog, merchantId: string | null) =>
  merchantId !== null &&
  (catalog.travelSites ?? []).some((s) => s.merchant === merchantId)

// "Only for hotels booked through Capital One Travel.": what the booking is
// for when the data says, else the kind asked about (null for travel as a
// whole).
export function siteReminder(site: TravelSite, kind: string | null): string {
  return travelSiteOnly(site.what ?? kind, site.site, site.prepaid === true)
}
