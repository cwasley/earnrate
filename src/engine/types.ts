import type { TaxNet } from './tax-payments.ts'
import type { z } from 'zod'
import type { Credit, PaymentMethod } from '../schema/card.ts'
import type { Network } from '../schema/common.ts'
import type { ProtectionNote } from './protections.ts'
import type { CreditSetup } from './text.ts'

export type Channel = 'online' | 'in_store'

export type Purchase = {
  merchant: string
  amount: number | null // dollars; null when unknown
  channel: Channel | null // null when unknown
  date: string // YYYY-MM-DD, decides cap periods, chosen-category quarters and rule windows
  country: string // ISO code; anything but 'US' is a purchase abroad
  payment?: PaymentMethod | null // null or absent when unknown
}

export type Confidence = 'high' | 'medium' | 'low'

export type MerchantResolution = {
  input: string
  merchantId: string | null
  resolvedName: string
  category: string
  likelyMcc: number | null
  // null means unknown. A resolved merchant without an `accepts` list is
  // assumed to take all major networks.
  accepts: z.infer<typeof Network>[] | null
  ambiguity: { mayCodeAs: string[]; note: string } | null
  channel: Channel | null
  confidence: Confidence
  // 'caller': the category came with the request (an MCP client or --category)
  // for a merchant earnrate doesn't know. 'category': the question was about a
  // kind of purchase ("restaurants"), not a store.
  source: 'override' | 'seed' | 'llm' | 'caller' | 'category' | 'none'
  bookedVia: string[] // merchant ids for other ways to book the same thing
  inference: {
    model: string
    rationale: string
    classifiedOn: string // YYYY-MM-DD
    cached: boolean
  } | null // set only when source is 'llm'
  // A kind of purchase where each bank lists its own services (streaming),
  // answered as at the store in the cheat sheet's row for it. Never set for a
  // store or service with a name of its own, known or not.
  like?: { merchantId: string; name: string }
  // Where it's paid, typed after what's bought: "in paris", or "abroad"
  // (one of a closed set of words) for a purchase outside the U.S. `country`:
  // the one a web address typed (`words`) ends in, assumed until one is given.
  place?: { words: string; abroad: boolean; country?: string }
  // How it's paid, typed after what's bought ("in store", "in app"), or
  // anywhere with a store or a kind of purchase ("online", "website"). The
  // answer then takes `channel` as given.
  channelWords?: string
  // Words typed with a store or a kind of purchase for an order picked up
  // there ("pickup", "curbside"), with no channel given: counted as in store,
  // though it may be paid for online.
  pickup?: string
  // A gift card, sold at this store: the words that say so, those that say
  // whose (`of`), whether it's the store's own, and how it's bought when
  // that's typed.
  giftCard?: { words: string; of: string; own: boolean; how?: 'app' | 'web' }
  // A payment many banks don't count as a purchase ("venmo", "lottery"): the
  // kind, in data/purchase-terms.yaml, its name to start a sentence, and how
  // it's paid when the words say so ("paypal to mom").
  cashLike?: { kind: string; what: string; plural?: true; through?: 'paypal' }
  // The store this one is inside ("starbucks in target"), and the cards whose
  // terms pay that store's rate here.
  inside?: { at: string; cards: string[] }
  // A booking made through a travel site or agency: "Hilton through Chase
  // Travel" is ranked as that site's hotel booking and `brand` names the
  // hotel left out; "hotel through Expedia" keeps the agency, with no brand.
  // `assumed`: a bare site's answer took this kind of booking on itself.
  bookedThrough?: { brand: string | null; site: string; assumed?: true }
}

export type RankedCard = {
  cardId: string
  cardName: string
  checkoutLabel: string | null
  matchedRule: string | null // null when only the base rate applies
  rate: number // currency units per dollar, blended across a cap when an amount is known
  currency: string // after pooling
  centsPerUnit: number
  effectiveReturnPct: number // net of a foreign transaction fee abroad
  // Dollars, when the amount is known: on `charged`, less what a credit with
  // `earnsOnRest` pays.
  earned: number | null
  // What the card is charged when the amount is known: the amount, less a
  // credit taken off at checkout (`credit.checkout`), which earns nothing.
  charged: number | null
  foreignFee: number | null // percent charged on this purchase, when any
  // Points from a spend milestone this purchase reaches, and their worth.
  // They count toward the ranking; `effectiveReturnPct` and `earned` don't include them.
  milestoneBonus: { points: number; dollars: number } | null
  // A merchant statement credit the card has here. With `dollars` above 0 it
  // counts toward the ranking, like `milestoneBonus`; `effectiveReturnPct` and
  // `earned` stay the card's own rate. `dollars` is null without an amount and
  // 0 when the credit doesn't count (not enrolled, or used up).
  credit: {
    id: string
    name: string
    // The issuer's name for it ("Uber Cash"), said in place of "<name> credit".
    called: string | null
    // Taken off at checkout, not paid back later: the card earns only on
    // `charged`.
    checkout: boolean
    // Paid back later, so `charged` includes it, but the part it covers earns
    // nothing.
    earnsOnRest?: true
    // A balance any card on this card's network spends (Uber Cash): what
    // each held card adds to it this period. Every such card's row has the
    // same balance, and `left` and `dollars` are all of it.
    from: { cardId: string; label: string; left: number }[] | null
    amount: number
    month_amounts?: Credit['month_amounts']
    periodAmount: number // this period's: a month can pay more
    period: Credit['period']
    enrolled: boolean
    left: number | null // this period, before this purchase
    until: string | null
    dollars: number | null
    // The issuer's word for turning it on: enroll, or activate (with the
    // membership it comes with, like DashPass).
    setup: CreditSetup
    // A credit paid only on a travel site whose period earnrate can't track:
    // the rate is counted as if it's used, since the part it pays may earn
    // nothing, and the headline says so.
    assumedUsed?: true
  } | null
  // Ranked ahead of the rates on its credit's dollars left (no amount given,
  // see `Recommendation.creditLead`): show `credit.left`, not a percent.
  leadsOnCredit: boolean
  capped: boolean // the winning rule has a cap
  reasoning: string[]
  warnings: string[]
  // Only in answers that count travel sites (`travelSites`), for a kind of
  // travel: the card's own travel site booking its rate needs, and the
  // reminder said with it ("Only for hotels booked through Citi Travel.").
  through?: TravelSiteBooking
  reminder?: string
  // With `through`: what the card earns booked direct.
  direct?: { effectiveReturnPct: number }
  // For a named hotel, airline or rental company: what booking it through
  // the card's own travel site earns instead, when that's more.
  siteOption?: TravelSiteBooking & { effectiveReturnPct: number }
  // Rewards spendable only at one brand, on a purchase elsewhere: they
  // count nothing toward the ranking. `short` takes the place of the pick's
  // and a row's "0%", what they're worth at the brand: "1.5% · REI only".
  // `place` names the brand in a sentence ("Gap brands"); `where` lists
  // every store, for the cheat sheet's footer only.
  brandOnly?: { where: string; place: string; short: string }
  // What was bought, when the card earns nothing on it ("gift cards").
  nothingOn?: string
}

export type TravelSiteBooking = {
  merchantId: string // the site booking's merchant
  site: string // the site's name: "Capital One Travel"
  prepaid: boolean
}

export type ExcludedCard = {
  cardId: string
  cardName: string
  checkoutLabel: string | null
  network: z.infer<typeof Network>
  reason: string // about the merchant, so cards excluded for one reason share it
}

export type Recommendation = {
  decision: {
    cardId: string
    checkoutLabel: string | null
    effectiveReturnPct: number
    confidence: Confidence
  } | null
  merchant: MerchantResolution
  // The category's note, or for a federal tax what the pick nets after the
  // lowest IRS processor fee. Every surface shows it with the pick, before
  // the ranking; with no ranking (rent) it's the whole answer.
  categoryNote: string | null
  // A federal tax's headline in the pick's figure's place ("Nets about
  // $12.50 after the IRS fee"), and its note without the figure: then
  // `categoryNote` is that note.
  taxNet: TaxNet | null
  ranked: RankedCard[]
  // Set, with no `decision`, when no ranked card earns anything, or every
  // one earns rewards spendable only at another brand (and no welcome bonus
  // or credit decides): said in the pick's place. The ranking then goes by what costs least, then by
  // what the rewards are worth at their brand.
  noneSpendable?: string
  excluded: ExcludedCard[]
  assumptions: string[]
  warnings: string[]
  notes: string[] // ties and what-ifs that aren't warnings
  sensitivity: string | null
  // Set when an open welcome bonus decides the pick over the best earner.
  bonus: {
    cardId: string
    checkoutLabel: string | null
    remaining: number // dollars of spend still needed
    deadline: string
    daysLeft: number
    value: number | null // dollars, at the wallet's point values
    costHere: number | null // dollars less than the best earner, when the amount is known
    // On a federal tax that costs more than it earns even with the bonus:
    // says so, in place of any reason to pay it with the card.
    stillCosts?: string
  } | null
  // With no amount, a held card's credit here that's ready to use (needs no
  // enrolling or is marked enrolled, money left this period, no minimum
  // purchase) puts the card first: it's the decision, though
  // `decision.effectiveReturnPct` stays its rate. Several: the most left
  // first. Never for every-card answers or listed credits.
  creditLead: {
    cardId: string
    creditId: string
    left: number // dollars this period
    then: string | null // the best card by rate past the credit, when another
    detail: string // "its Uber credit has $35 left this month, so…"
    after: string | null // "Once it's used up, … earns 2%."
    text: string // the whole answer: "Use Amex Platinum: …"
  } | null
  // A balance from the wallet's cards that any card on one network spends
  // here (Uber Cash on Amex Gold and Platinum, spent with any Amex): `cardId`
  // is the card to pay with, the network's best earner here. With an amount,
  // what the balance pays and what that card is charged.
  balance: {
    name: string // "Uber Cash"
    network: string
    left: number // dollars this period, all the cards' together
    period: Credit['period']
    from: { cardId: string; left: number }[]
    cardId: string
    applied: number | null
    charged: number | null
    text: string // "Your Uber Cash covers up to $45 this month (…). Pay with…"
  } | null
  // Perks at this store that a held card gives only when it pays (DashPass),
  // when the pick is another card: one line each, said right under the pick.
  // `more` is what the pick earns over that card, with an amount.
  perks: {
    cardId: string
    perkId: string
    name: string
    more: number | null
    text: string
  }[]
  // For a phone bill or a car rental: one line naming the held card with the
  // strongest cell phone protection or rental car coverage (the pick when
  // it's as strong), what it needs and, when it isn't the pick, what paying
  // with it instead gives up (`trade`); `cards` lists every held card that
  // has one. It settles only an exact tie: the pick earns the most.
  protections: ProtectionNote[]
  // Other cards whose credit here pays only once enrolled, which the wallet
  // doesn't mark: ranked right after the pick, each with a line for under it.
  ifEnrolled: {
    cardId: string
    creditId: string
    left: number
    text: string // "Or Amex Platinum, if you've enrolled its Lululemon credit: …"
  }[]
  // With the payment unknown: ways of paying that would put a card at the
  // top or raise the winner, the same ones the assumptions name.
  ifPaying: {
    cardId: string
    cardName: string // its checkout label when it has one
    payment: PaymentMethod
    earn: string
  }[]
  // With `travelSites`, for a travel site: its bookings that earn more than
  // the site does, the best card for each, as the notes say them.
  bookedAs?: {
    merchantId: string
    name: string
    cardId: string
    effectiveReturnPct: number
  }[]
  // A ranked card whose bonus here, running and open for activation now,
  // would earn more than the pick once activated. `text` is also in `notes`;
  // surfaces show it right under the pick.
  activateFirst?: {
    cardId: string
    ruleId: string
    text: string
  }
  // The same for a ranked card's category choice with nothing picked: the
  // option that covers this purchase would earn more than the pick.
  pickFirst?: {
    cardId: string
    choiceId: string
    option: string
    text: string
  }
}

export type RecordedPurchase = {
  payment?: PaymentMethod | null
  cardId: string
  merchant: string
  amount: number
  date: string
  channel: Channel | null
}
