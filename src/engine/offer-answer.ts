// Which card to get next, as Claude, ChatGPT and the command line answer it:
// Next card's groups (worthOffers), or, for cards the person named, each
// one's own answer (cardWorthView) from the same runs. Node-free.
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { placedAmong } from './memberships.ts'
import { signedDollars } from './next-card-text.ts'
import {
  cardWorthBasis,
  cardWorthView,
  worthOffers,
  worthRuns,
  type CardWorthView,
  type WorthComparison,
  type WorthOffer,
} from './offer-worth.ts'
import type { WorthAgainst } from './offer-worth-text.ts'
import {
  historyOf,
  offerOrder,
  type OfferFilters,
  type OfferSummary,
} from './offers.ts'
import type { MembersOnly } from './simulate.ts'
import type { SpendingAmounts, SpendingSummary } from './spending-range.ts'

export type OfferAnswer = {
  spending: SpendingSummary
  worth: WorthComparison
  // The cards named to compare, by id: null when every card is ranked. A
  // card held or closed to applicants has none.
  named: Map<string, CardWorthView> | null
}

export function offerAnswer(
  catalog: Catalog,
  wallet: Wallet,
  filters: OfferFilters,
  today: string,
  spending: SpendingAmounts,
  startingOut = false,
): OfferAnswer {
  const history = wallet.cards.length > 0 ? null : historyOf(wallet)
  const options = {
    history,
    startingOut,
    runs: worthRuns(catalog, wallet, spending, today, startingOut),
  }
  const { kind, range, low, middle, top } = spending
  return {
    spending: {
      kind,
      range,
      low: { monthly: low.monthly },
      middle: { monthly: middle.monthly },
      top: { monthly: top.monthly },
    },
    worth: worthOffers(catalog, wallet, filters, today, spending, options),
    named:
      filters.only === undefined
        ? null
        : new Map(
            filters.only.flatMap((id) => {
              const basis = cardWorthBasis(
                catalog,
                wallet,
                id,
                today,
                spending,
                options,
              )
              return basis === null ? [] : [[id, cardWorthView(basis)]]
            }),
          ),
  }
}

export type ShownOffers = {
  keep: WorthOffer[]
  bonus: WorthOffer[]
  leftOut: WorthOffer[] // only for cards named
  // The bank would open the card but likely won't give its bonus, and it
  // isn't worth it without, or its group is cut short before it.
  noBonus: WorthOffer[]
  unlikely: WorthOffer[] // the bank likely won't open the card
  held: OfferSummary[]
  membersOnly: MembersOnly<WorthOffer>[]
  more: { keep: number; bonus: number } // left out of `keep` and `bonus`
}

// What an answer shows: every card named, or up to `each` from a group.
export function shownOffers(
  { worth: w, named }: OfferAnswer,
  each: number,
): ShownOffers {
  const cut = named === null ? w.keep.slice(each) : []
  const ruledOut = cut.filter((o) => o.ineligible !== null)
  const refused = w.leftOut.filter((o) => o.refused !== null)
  const noBonus = [
    ...ruledOut,
    ...w.leftOut.filter((o) => o.refused === null && o.ineligible !== null),
  ]
  const unlikely = [...w.unlikely, ...refused]
  if (named !== null)
    return {
      keep: w.keep,
      bonus: w.bonus,
      leftOut: w.leftOut.filter(
        (o) => !unlikely.includes(o) && !noBonus.includes(o),
      ),
      noBonus,
      unlikely,
      held: w.held,
      membersOnly: w.membersOnly,
      more: { keep: 0, bonus: 0 },
    }
  const members = (group: 'keep' | 'bonus') =>
    placedAmong(
      w.membersOnly.filter((o) => o.group === group && o.ineligible === null),
      w[group],
      each,
      offerOrder,
    )
  return {
    keep: w.keep.slice(0, each),
    bonus: w.bonus.slice(0, each),
    leftOut: [],
    noBonus,
    unlikely,
    held: w.held.slice(0, each),
    membersOnly: [...members('keep'), ...members('bonus')],
    more: {
      keep: cut.length - ruledOut.length,
      bonus: Math.max(0, w.bonus.length - each),
    },
  }
}

export const shownIds = (s: ShownOffers): string[] =>
  offersOf(s).map((o) => o.cardId)

const offersOf = (s: ShownOffers): (WorthOffer | OfferSummary)[] => [
  ...s.keep,
  ...s.bonus,
  ...s.leftOut,
  ...s.noBonus,
  ...s.unlikely,
  ...s.held,
]

// A card's two years as an answer says them: its own sentence when it was
// named, else "+$409 over two years. Then about even".
export const offerYearText = (
  o: WorthOffer,
  named: OfferAnswer['named'],
): string =>
  named?.get(o.cardId)?.sentence ??
  `${signedDollars(o.plan.twoYears)} over two years. ${o.then}.`

type OfferPlanText = WorthOffer['plan'] & { yearText: string }

// The answer as data, for a tool's result and `--json`.
export type OfferData = {
  offers: (Omit<OfferSummary, 'plan'> &
    Partial<Omit<WorthOffer, keyof OfferSummary>> & {
      plan: OfferPlanText | null
    })[]
  membersOnly: {
    cardId: string
    cardName: string
    membership: string
    membershipFee: number // dollars a year, counted in twoYears
    twoYears: number
    firstYearValue: number
  }[]
  withoutOffer: string[]
  typical: boolean // no spending was given
  spending: {
    kind: SpendingSummary['kind']
    range: string | null // "$500 to $1,000"
    low: number // dollars a month
    middle: number
    top: number
  }
  against: WorthAgainst
  none: WorthComparison['none']
  notes: string[]
}

export function offerData(a: OfferAnswer, shown: ShownOffers): OfferData {
  const { spending: s, worth, named } = a
  return {
    offers: offersOf(shown).map((o) => ({
      ...o,
      plan:
        'group' in o ? { ...o.plan, yearText: offerYearText(o, named) } : null,
    })),
    membersOnly: shown.membersOnly.map((o) => ({
      cardId: o.cardId,
      cardName: o.cardName,
      membership: o.membership,
      membershipFee: o.membershipFee,
      twoYears: o.plan.twoYears,
      firstYearValue: o.firstYearValue,
    })),
    withoutOffer: worth.withoutOffer,
    typical: s.kind === 'typical',
    spending: {
      kind: s.kind,
      range: s.range?.name ?? null,
      low: s.low.monthly,
      middle: s.middle.monthly,
      top: s.top.monthly,
    },
    against: worth.against,
    none: worth.none,
    notes: worth.notes,
  }
}
