import type { BillPrices } from './bill-prices.ts'
import type { Card } from './card.ts'
import type { OfferRecord, Release } from './changes.ts'
import type { Category } from './category.ts'
import type { CostcoTravel } from './costco-travel.ts'
import type { SourceStatus } from './checks.ts'
import type { CountryCurrencies } from './country-currencies.ts'
import type { CruiseLine } from './cruise-lines.ts'
import type { Currency } from './currency.ts'
import type { Issuer } from './issuer.ts'
import type { Membership } from './membership.ts'
import type { Merchant } from './merchant.ts'
import type { Perks } from './perks.ts'
import type { Port } from './ports.ts'
import type { Protections } from './protections.ts'
import type { PurchaseTerms } from './purchase-terms.ts'
import type { TaxPayments } from './tax-payments.ts'
import type { Territories } from './territories.ts'
import type { TravelSite } from './travel-sites.ts'

export type Catalog = {
  categories: Category[]
  currencies: Currency[]
  issuers: Issuer[]
  memberships: Membership[]
  cards: Card[]
  merchants: { seed: Merchant[]; overrides: Merchant[] }
  // Issuer changes and corrections to cards from data/changes.yaml, newest
  // release first (holderReleases), for the to-do list.
  changes?: Release[]
  // Each card's welcome offer starts and issuer changes, for its history.
  offerRecords?: OfferRecord[]
  // Checkout credits and store perks from data/perks.yaml: built into the
  // engine, never in the catalog file the iPhone app downloads.
  perks?: Perks
  // What cards' terms leave out (betting, sending money, a bonus's taxes)
  // from data/purchase-terms.yaml, kept out of the app's catalog file the
  // same way.
  purchaseTerms?: PurchaseTerms
  // Cell phone and rental car protections from data/protections.yaml, kept
  // out of the app's catalog file the same way.
  protections?: Protections
  // What each card's travel site books, from data/travel-sites.yaml, kept
  // out of the app's catalog file the same way.
  travelSites?: TravelSite[]
  // The IRS's card processors and their fees, from data/tax-payments.yaml,
  // kept out of the app's catalog file the same way.
  taxPayments?: TaxPayments
  // Subscriptions' monthly prices from data/bill-prices.yaml, Bills' default
  // amounts, kept out of the app's catalog file the same way.
  billPrices?: BillPrices
  countryCurrencies?: CountryCurrencies
  // Cruise ports from data/ports.yaml and Costco's own Costco Travel terms
  // from data/costco-travel.yaml, kept out of the app's catalog file the
  // same way.
  ports?: Port[]
  costcoTravel?: CostcoTravel
  // Each cruise line's onboard account from data/cruise-lines.yaml, kept
  // out of the app's catalog file the same way.
  cruiseLines?: CruiseLine[]
  // How banks treat U.S. territories, from data/territories.yaml, kept out
  // of the app's catalog file the same way.
  territories?: Territories
  // When each card last passed the source check, from checks/sources.json
  // (outside data/, so a check is never a data release).
  checks?: SourceStatus
}
