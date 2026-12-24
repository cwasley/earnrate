// Which card to get next, as Claude, ChatGPT and the command line answer it:
// Next card's groups (worthOffers), or, for cards the person named, each
// one's own answer (cardWorthView) from the same runs. Node-free.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { placedAmong } from './memberships.ts'
import { signedDollars } from './next-card-text.ts'
import {
  cardWorthBasis,
  cardWorthView,
  worthOffers,
  worthRuns,
  type CardWorthBasis,
  type CardWorthView,
  type WorthComparison,
  type WorthOffer,
} from './offer-worth.ts'
import {
  bestYearText,
  NONE_KEEP,
  type WorthAgainst,
  type WorthVerdict,
} from './offer-worth-text.ts'
import {
  historyOf,
  offerOrder,
  type OfferFilters,
  type OfferSummary,
} from './offers.ts'
import type { MembersOnly } from './simulate.ts'
import type { SpendingAmounts, SpendingSummary } from './spending-range.ts'
import { shortDate } from './text.ts'

// A card named to compare, with an answer or not.
export type NamedCard = {
  cardId: string
  cardName: string
  // Null for a card held, closed to applicants, or with no fee on file.
  view: CardWorthView | null
  // Why there's no answer; null with one, and for a card held.
  why: string | null
}

const closedText = (catalog: Catalog, card: Card) =>
  card.applications_closed === undefined
    ? null
    : `${catalog.issuers.find((i) => i.id === card.issuer)?.name ?? card.issuer} stopped taking applications for it on ${shortDate(card.applications_closed)}.`

export type OfferAnswer = {
  spending: SpendingSummary
  worth: WorthComparison
  // In the order an answer numbers them (namedOrder); null when every card
  // is ranked.
  named: NamedCard[] | null
}

type Answered = { basis: CardWorthBasis; view: CardWorthView }

// What `none` says of named cards: it speaks for each of them, so it's null
// when one is worth keeping or has no answer.
function noneOfNamed(
  answers: (Answered | null)[],
  against: WorthAgainst,
): WorthComparison['none'] {
  let best: CardWorthBasis | null = null
  for (const a of answers) {
    if (a === null || a.view.verdict === 'keep') return null
    if (
      a.basis.refused === null &&
      a.basis.years.middle.yearTwo > (best?.years.middle.yearTwo ?? -Infinity)
    )
      best = a.basis
  }
  if (best === null) return null
  const sure = Object.values(best.years).every((y) => y.yearTwo >= 0)
  return {
    title: NONE_KEEP,
    line: bestYearText(best.years.middle.yearTwo, sure, against),
  }
}

type Asked = { closed: string | null; answer: Answered | null }

// Worth keeping first, then the rest, then cards with no answer, and last
// the ones the bank likely won't open, or closed: each by its two years.
function namedOrder(a: Asked, b: Asked): number {
  const place = ({ closed, answer }: Asked) =>
    closed !== null || answer?.view.verdict === 'unlikely'
      ? 3
      : answer === null
        ? 2
        : answer.view.verdict === 'keep'
          ? 0
          : 1
  const years = (x: Asked) => x.answer?.basis.years.middle
  return (
    place(a) - place(b) ||
    (years(b)?.twoYears ?? 0) - (years(a)?.twoYears ?? 0) ||
    (years(b)?.yearOne ?? 0) - (years(a)?.yearOne ?? 0)
  )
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
  const worth = worthOffers(catalog, wallet, filters, today, spending, options)
  const heldIds = new Set(wallet.cards.map((c) => c.id))
  const answered = filters.only?.map((cardId) => {
    const card = catalog.cards.find((c) => c.id === cardId)
    const held = heldIds.has(cardId)
    const basis = cardWorthBasis(
      catalog,
      wallet,
      cardId,
      today,
      spending,
      options,
    )
    return {
      cardId,
      cardName: card?.name ?? cardId,
      held,
      closed: card && !held ? closedText(catalog, card) : null,
      answer: basis === null ? null : { basis, view: cardWorthView(basis) },
    }
  })
  answered?.sort(namedOrder)
  return {
    spending: {
      kind,
      range,
      low: { monthly: low.monthly },
      middle: { monthly: middle.monthly },
      top: { monthly: top.monthly },
    },
    worth:
      answered === undefined
        ? worth
        : {
            ...worth,
            none: noneOfNamed(
              answered.map((n) => n.answer),
              worth.against,
            ),
          },
    named:
      answered?.map(({ cardId, cardName, held, closed, answer }) => ({
        cardId,
        cardName,
        view: answer?.view ?? null,
        why:
          answer === null && !held
            ? (closed ??
              "Its annual fee isn't on file, so earnrate can't say if it's worth it.")
            : null,
      })) ?? null,
  }
}

export type ShownOffers = {
  // Every offer shown, in the answer's order. Cards named are in no group.
  offers: (WorthOffer | OfferSummary)[]
  keep: WorthOffer[]
  bonus: WorthOffer[]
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
  if (named !== null) {
    const every = [
      ...w.keep,
      ...w.bonus,
      ...w.unlikely,
      ...w.leftOut,
      ...w.held,
      ...w.membersOnly.map(({ membership: _, ...o }) => o),
    ]
    return {
      offers: named.flatMap(
        (n) => every.find((o) => o.cardId === n.cardId) ?? [],
      ),
      keep: [],
      bonus: [],
      noBonus: [],
      unlikely: [],
      held: [],
      membersOnly: [], // each card's own answer names its membership
      more: { keep: 0, bonus: 0 },
    }
  }
  const cut = w.keep.slice(each)
  const ruledOut = cut.filter((o) => o.ineligible !== null)
  const refused = w.leftOut.filter((o) => o.refused !== null)
  const noBonus = [
    ...ruledOut,
    ...w.leftOut.filter((o) => o.refused === null && o.ineligible !== null),
  ]
  const unlikely = [...w.unlikely, ...refused]
  const members = (group: 'keep' | 'bonus') =>
    placedAmong(
      w.membersOnly.filter((o) => o.group === group && o.ineligible === null),
      w[group],
      each,
      offerOrder,
    )
  const keep = w.keep.slice(0, each)
  const bonus = w.bonus.slice(0, each)
  const held = w.held.slice(0, each)
  return {
    offers: [...keep, ...bonus, ...noBonus, ...unlikely, ...held],
    keep,
    bonus,
    noBonus,
    unlikely,
    held,
    membersOnly: [...members('keep'), ...members('bonus')],
    more: {
      keep: cut.length - ruledOut.length,
      bonus: Math.max(0, w.bonus.length - each),
    },
  }
}

export const shownIds = (s: ShownOffers): string[] =>
  s.offers.map((o) => o.cardId)

export const viewOf = (named: OfferAnswer['named'], cardId: string) =>
  named?.find((n) => n.cardId === cardId)?.view ?? null

// A card's two years as an answer says them: its own sentence when it was
// named, else "+$409 over two years. Then about even".
export const offerYearText = (
  o: WorthOffer,
  named: OfferAnswer['named'],
): string =>
  viewOf(named, o.cardId)?.sentence ??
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
  // Each card named, one with no public offer included, in the order the
  // answer numbers them.
  named: {
    cardId: string
    cardName: string
    // Null for a card held, closed to applicants, or with no fee on file,
    // whose `text` says which; `text` is null for one held.
    verdict: WorthVerdict | null
    twoYears: number | null
    text: string | null
  }[]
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
    offers: shown.offers.map((o) => ({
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
    named: (named ?? []).map(({ cardId, cardName, view, why }) => ({
      cardId,
      cardName,
      verdict: view?.verdict ?? null,
      twoYears: view?.twoYears ?? null,
      text: view?.sentence ?? why,
    })),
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
