// Card travel sites (data/travel-sites.yaml): which site bookings an answer
// about a kind of travel can count, and the reminder a pick that earns its
// rate only there carries.
import {
  findMerchant,
  merchantFamily,
  normalizeMerchantName,
  resolveMerchantById,
} from '../merchants/resolve.ts'
import type { Card, Credit, Rule } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Merchant } from '../schema/merchant.ts'
import type { TravelSite } from '../schema/travel-sites.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { EPSILON } from './compare.ts'
import { creditDepends } from './account-terms.ts'
import { creditKind } from './checkout.ts'
import { creditCovers, liveCredits } from './credits.ts'
import {
  evaluateCard,
  purchaseContext,
  type CardEvaluation,
  type PurchaseContext,
} from './evaluate.ts'
import { creditWhere } from './rule-text.ts'
import {
  airlineBillsText,
  ANYTHING_ELSE,
  assumedBookingText,
  bookedAsKindsText,
  bookedThroughText,
  creditBack,
  creditTermsAfter,
  money,
  siteCreditAssumption,
  siteCreditText,
  travelSiteOnly,
} from './text.ts'
import type { Channel, MerchantResolution, Purchase } from './types.ts'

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

// The data's entry for a site or one of its bookings.
export const travelSiteOf = (
  catalog: Catalog,
  merchantId: string,
): TravelSite | null =>
  (catalog.travelSites ?? []).find((s) => s.merchant === merchantId) ?? null

export const isTravelSite = (catalog: Catalog, merchantId: string | null) =>
  merchantId !== null &&
  (catalog.travelSites ?? []).some((s) => s.merchant === merchantId)

// "Only for hotels booked through Capital One Travel.": what the booking is
// for when the data says, else the kind asked about (null for travel as a
// whole).
export function siteReminder(site: TravelSite, kind: string | null): string {
  return travelSiteOnly(site.what ?? kind, site.site, site.prepaid === true)
}

// A rule's note in an answer about a booking on a travel site (`booking`,
// null elsewhere). Sentences about another kind of booking on the same
// site ("The first $100 of Chase Travel hotel purchases …" on a flight) are
// left out, and, when the reminder line is shown, so are those it already
// says ("Only when booked through Capital One Travel.", "Prepaid hotels
// only."). With `creditSaid`, the answer has its own line for the card's
// credit there, so a sentence saying only that the credited part earns
// nothing is left out too; one that goes on to something else (Venture X's
// incidentals) or names the credit for another reason (Bilt's portal bonus)
// stays.
export function noteAtBooking(
  catalog: Catalog,
  note: string,
  booking: TravelSite | null,
  reminderShown: boolean,
  creditSaid = false,
): string {
  if (booking === null) return note
  // "Chase Travel hotel": how a note names one kind of the site's bookings.
  const kind = (what: string) => `${booking.site} ${what.replace(/s$/, '')}`
  const own = booking.what === undefined ? null : kind(booking.what)
  const others =
    own === null
      ? []
      : (catalog.travelSites ?? []).flatMap((s) =>
          s.site === booking.site &&
          s.what !== undefined &&
          !s.books.some((k) => booking.books.includes(k))
            ? [kind(s.what)]
            : [],
        )
  const said = [
    travelSiteOnly(null, booking.site),
    travelSiteOnly(null, booking.site, true),
  ]
  const repeats = (sentence: string) =>
    reminderShown &&
    (said.includes(sentence) ||
      (booking.prepaid === true && /^Prepaid [^.]+ only\.$/.test(sentence)))
  const elsewhere = (sentence: string) =>
    own !== null &&
    !sentence.includes(own) &&
    others.some((o) => sentence.includes(o))
  const credit = (sentence: string) =>
    creditSaid &&
    /\bcredit\b.*\bearns? no\b/.test(sentence) &&
    !sentence.includes(', and ')
  return note
    .split(/(?<=\.) (?=\S)/)
    .filter(
      (sentence) =>
        !repeats(sentence) && !elsewhere(sentence) && !credit(sentence),
    )
    .join(' ')
}

// A spending line counts travel sites when it's a kind of travel a site
// books (flights, hotels), not travel as a whole: "Other travel" is trains,
// tours and agencies too.
export const linesCountSites = (catalog: Catalog, category: string): boolean =>
  category !== 'travel' && siteBookings(catalog, category).length > 0

// Whether a booking at this merchant (a site or one of its bookings) is
// counted in answers about a kind of travel: some site booking for a kind
// other than travel as a whole is it or one of its brands.
export const countedForKinds = (catalog: Catalog, merchantId: string) =>
  (catalog.travelSites ?? []).some(
    (s) =>
      s.books.some((k) => k !== 'travel') &&
      merchantFamily(catalog, s.merchant).includes(merchantId),
  )

// A site booking ready to evaluate a card's rules on: its merchant as a
// purchase resolves, its family and the purchase there.
export type SiteContext = {
  booking: SiteBooking
  family: string[]
  merchant: MerchantResolution
  ctx: PurchaseContext
}

export function siteContexts(
  catalog: Catalog,
  wallet: Wallet,
  category: string,
  purchase: Pick<Purchase, 'amount' | 'date' | 'country' | 'payment'> & {
    channel?: Channel | null
  },
): SiteContext[] {
  return siteBookings(catalog, category).flatMap((booking) => {
    const merchant = resolveMerchantById(
      catalog,
      booking.merchant.id,
      purchase.channel ?? null,
    )
    if (!merchant) return []
    return [
      {
        booking,
        family: merchantFamily(catalog, booking.merchant.id),
        merchant,
        ctx: purchaseContext(
          catalog,
          wallet,
          merchant,
          merchant.category,
          purchase,
        ),
      },
    ]
  })
}

// The card at the better of booking direct and its own site bookings: a
// booking counts only where a rule of the card names it and that rule is
// what pays there. Booking direct wins a tie.
export function bestThrough(
  card: Card,
  held: WalletCard,
  direct: CardEvaluation,
  sites: readonly SiteContext[],
  date?: string,
): { evaluation: CardEvaluation; site: SiteContext | null } {
  let evaluation = direct
  let site: SiteContext | null = null
  if (sites.length === 0) return { evaluation, site }
  const named = card.rules.flatMap((r) => r.match.merchants ?? [])
  for (const s of sites) {
    if (!named.some((id) => s.family.includes(id))) continue
    const there = evaluateCard(
      card,
      held,
      date === undefined ? s.ctx : { ...s.ctx, date },
    )
    const rule = there.best.rule
    if (
      !rule ||
      !(rule.match.merchants ?? []).some((id) => s.family.includes(id))
    )
      continue
    if (there.best.rate > evaluation.best.rate + EPSILON) {
      evaluation = there
      site = s
    }
  }
  return { evaluation, site }
}

// A credit paid only on a card's travel site (its sites or their bookings,
// by merchant kind, which the iPhone's catalog has too).
export const creditOnlyAtSite = (catalog: Catalog, credit: Credit) =>
  !credit.listed &&
  (credit.match?.categories ?? []).length === 0 &&
  (credit.match?.merchants ?? []).length > 0 &&
  (credit.match?.merchants ?? []).every((id) => {
    const kind = findMerchant(catalog, id)?.kind
    return kind === 'portal' || kind === 'booking'
  })

// A card's statement credits that pay on a booking at this site booking,
// for the line under a pick that needs its site. Never ranked on: they
// don't lead an answer about a kind of travel.
export function siteCredits(
  catalog: Catalog,
  card: Card,
  held: WalletCard | null,
  merchantId: string,
  date: string,
  country: string,
): Credit[] {
  const at = resolveMerchantById(catalog, merchantId, null)
  if (!at) return []
  return liveCredits(catalog, card, held, date).filter((c) =>
    creditCovers(catalog, card, c, at, country),
  )
}

// "Capital One Venture X also gives $300 back each cardmember year at
// Capital One Travel.", and the assumption its rate is counted on the whole
// booking: one of each for the first such credit.
export function siteCreditLines(
  catalog: Catalog,
  card: Card,
  held: WalletCard | null,
  name: string,
  merchantId: string,
  date: string,
  country: string,
): { note: string; assumption: string } | null {
  const [credit] = siteCredits(catalog, card, held, merchantId, date, country)
  if (!credit) return null
  const where = creditWhere(catalog, credit)
  const kind = creditKind(catalog, card, credit)
  const depends = held && creditDepends(catalog, card, held, credit.id, date)
  const terms = depends ? { ...credit, valid_to: undefined } : credit
  return {
    note: `${siteCreditText(
      name,
      `${creditBack({ ...credit, ...kind })} ${where}${creditTermsAfter(where, terms)}`,
    )}${depends ? ` ${depends.replace(/^Ends/, 'It ends')}` : ''}`,
    assumption: siteCreditAssumption(
      name,
      money(credit.amount),
      kind.earnsOnRest,
    ),
  }
}

// The kind of booking a bare travel site's answer assumes, the one each such
// site pays its top rate on (Collin's call, 2026-12-12).
const ASSUMED_KIND = 'travel.hotels'

// Issuers pay an airline card's airline rate on what the airline bills,
// which a ticket bought through a travel site may or may not be.
const AIRLINES = 'travel.flights'

// A site's other ways to book, beside the one assumed, for the lines that
// say what earns more there: `site` words them as `bookedAsText` does.
export type OtherBooking = {
  merchant: MerchantResolution
  site: Pick<TravelSite, 'site' | 'what' | 'prepaid'>
}

// One line per card and rate over the other bookings where a card earns
// more than the pick, in the site's order.
export function otherBookingLines(
  found: {
    other: OtherBooking
    card: string
    cardId: string
    rule: Rule | null | undefined
    pct: number
  }[],
): string[] {
  const regularTravel = (rule: Rule | null | undefined) =>
    rule?.match.categories?.includes('travel') === true &&
    !rule.match.merchants?.length
  const fallback = found.find(
    (f) => f.other.site.what === ANYTHING_ELSE && regularTravel(f.rule),
  )
  const groups = new Map<string, typeof found>()
  for (const f of found) {
    const regular = fallback?.cardId === f.cardId && regularTravel(f.rule)
    const key = `${f.cardId} ${f.pct.toFixed(4)}${regular ? ' travel' : ''}`
    groups.set(key, [...(groups.get(key) ?? []), f])
  }
  return [...groups.values()].flatMap((g) => {
    const [first] = g
    return first
      ? [
          bookedAsKindsText(
            g.map((f) => f.other.site),
            first.card,
            first.pct,
            fallback !== undefined && g.includes(fallback),
          ),
        ]
      : []
  })
}

const ruleNames = (catalog: Catalog, ids: readonly string[]) =>
  catalog.cards.some((card) =>
    card.rules.some((r) =>
      (r.match.merchants ?? []).some((id) => ids.includes(id)),
    ),
  )

// Whether a card's rule names the brand but not the site it's booked
// through: only such a card may earn less there than with the brand.
const loseBrandRate = (
  catalog: Catalog,
  brand: readonly string[],
  site: readonly string[],
) =>
  catalog.cards.some((card) =>
    card.rules.some((r) => {
      const ids = r.match.merchants ?? []
      return (
        ids.some((id) => brand.includes(id)) &&
        !ids.some((id) => site.includes(id))
      )
    }),
  )

// Words that may follow a site's name with it still named alone.
const SITE_WORDS =
  /\s+(?:site|website|portal|app|booking|bookings|reservation|reservations)$/

// Whether what was typed is the site's name alone ("Capital One Travel
// portal"), not with other words after it ("Capital One Travel insurance").
function namedAlone(site: Merchant, input: string): boolean {
  const typed = normalizeMerchantName(input)
    .replace(/^the\s+/, '')
    .replace(SITE_WORDS, '')
  return [site.name, ...site.aliases, ...site.domains].some(
    (n) => normalizeMerchantName(n) === typed,
  )
}

// A travel site asked about by its name alone, where a card's rule names
// one of its bookings (so what's booked changes what a card earns):
// answered as its hotel booking. The site's other bookings and the site
// itself (with no bookings of its own, so it isn't assumed again) come back
// to say what earns more on them. Sites that pay one rate on everything
// (no rule names a booking) stay as they are.
export function assumedBooking(
  catalog: Catalog,
  merchant: MerchantResolution,
): { booking: MerchantResolution; others: OtherBooking[] } | null {
  const id = merchant.merchantId
  if (id === null || merchant.bookedThrough || merchant.bookedVia.length === 0)
    return null
  const site = findMerchant(catalog, id)
  if (site?.kind !== 'portal' || !namedAlone(site, merchant.input)) return null
  const kind = merchant.bookedVia.find((b) =>
    travelSiteOf(catalog, b)?.books.includes(ASSUMED_KIND),
  )
  const entry = kind === undefined ? null : travelSiteOf(catalog, kind)
  if (kind === undefined || entry === null) return null
  if (!ruleNames(catalog, merchant.bookedVia)) return null
  const at = resolveMerchantById(catalog, kind, merchant.channel)
  if (!at) return null
  const kept = {
    input: merchant.input,
    ...(merchant.place ? { place: merchant.place } : {}),
    ...(merchant.channelWords ? { channelWords: merchant.channelWords } : {}),
  }
  const others = merchant.bookedVia.flatMap((b): OtherBooking[] => {
    const site = travelSiteOf(catalog, b)
    const there = resolveMerchantById(catalog, b, merchant.channel)
    return b === kind || !site || !there ? [] : [{ merchant: there, site }]
  })
  return {
    booking: {
      ...at,
      ...kept,
      bookedThrough: { brand: null, site: entry.site, assumed: true },
    },
    others: [
      ...others,
      {
        merchant: { ...merchant, bookedVia: [] },
        site: { site: entry.site, what: ANYTHING_ELSE },
      },
    ],
  }
}

// What an answer took from a booking typed with its site: the kind assumed
// for a bare site, or the brand left out ("Booked through Chase Travel, not
// with Hilton, …"), and for an airline that it may bill the ticket itself.
export function bookedThroughAssumptions(
  catalog: Catalog,
  merchant: MerchantResolution,
): string[] {
  const booked = merchant.bookedThrough
  if (booked === undefined) return []
  if (booked.assumed) {
    const what =
      merchant.merchantId === null
        ? undefined
        : travelSiteOf(catalog, merchant.merchantId)?.what
    return what === undefined ? [] : [assumedBookingText(what)]
  }
  if (booked.brand === null) return []
  const brand = [
    ...catalog.merchants.overrides,
    ...catalog.merchants.seed,
  ].find((m) => m.name === booked.brand && m.kind === undefined)
  if (brand === undefined)
    return [bookedThroughText(booked.site, booked.brand, false)]
  const own = loseBrandRate(
    catalog,
    merchantFamily(catalog, brand.id),
    merchantFamily(catalog, merchant.merchantId),
  )
  return [
    bookedThroughText(booked.site, booked.brand, own),
    ...(own && brand.category === AIRLINES
      ? [airlineBillsText(booked.brand)]
      : []),
  ]
}
