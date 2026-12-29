// "Cheaper cards in its place": for a fee card the person holds, up to two
// cards with a lower fee and what each would add instead. The held card's own
// figure always comes from the fee section (`feeCheckView`), so the two halves
// can't disagree. Node-free: earnrate.dev runs it in the browser.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { catalogOn } from './account-terms.ts'
import { bonusStatus } from './bonus.ts'
import { bagsInPlace, brandUse } from './brand-use.ts'
import { cardRefusal } from './card-refusal.ts'
import { ABOUT_EVEN_DOLLARS } from './compare.ts'
import { nightStates } from './credits.ts'
import { ALL_PERSONAL_CARDS } from './explore.ts'
import type {
  FeeCheckAgainst,
  FeeCheckKind,
  FeeCheckLevelId,
  FeeCheckView,
} from './fee-check.ts'
import { feeCall } from './fee-verdict.ts'
import { SPENDING_LEVELS, type SpendingLevel } from './fee-worth.ts'
import { besideWallet, openBonuses, openRun } from './offer-worth.ts'
import { offerEligibility, offerShortTerms, withOfferDays } from './offers.ts'
import { inEffect } from './periods.ts'
import { renewalDue, type Spending } from './renewal.ts'
import { pickName } from './rule-text.ts'
import {
  BRAND_LEVELS,
  simulateAdditions,
  typicalSpendLines,
  type Addition,
  type BrandLevel,
} from './simulate.ts'
import { currencyName, shortCardName, wholeDollars } from './text.ts'
import { walletForYear } from './wallet-on.ts'

export const CHEAPER_TITLE = 'Cheaper cards in its place'
// Asked before it's worked out, since the answer weighs many cards.
export const CHEAPER_ASK = 'Would a card with a lower fee do as well?'
export const COMPARE_CHEAPER = 'Compare with cheaper cards'
export const CHEAPER_CARDS_MAX = 2
// The part with every row closed: no more words than this.
export const CHEAPER_WORDS_MAX = 30

export type CheaperCard = {
  cardId: string
  name: string
  // Where the names as given pass the word limit: without the bank's own name
  // where the row says "same bank".
  shortest: string
  fee: number // whole dollars
  // What it adds a year after its fee in the held card's place, in whole
  // dollars: none of its credits, and no welcome offer.
  net: number
  bags: number // the part of `net` from checked bags it makes free
  sameBank: boolean
  // The picks its figure needs: "quarterly picks", or "supermarket pick" for
  // one kept until changed that isn't the bank's default.
  picks: string | null
  offer: string | null // "20,000 points after $1,000 in 3 months"
}

// The slow part, for one level of the fee section and one comparison.
export type CheaperBasis = {
  cardId: string
  bank: string
  level: FeeCheckLevelId
  against: FeeCheckAgainst
  start: string // the year counted starts here: the renewal, or today
  finishing: boolean // its welcome bonus is still open
  nightUnvalued: boolean // a free night of its own isn't in its figure
  // Most added first. The first adds something; a second new card is named
  // only when it's worth getting.
  best: CheaperCard[]
  version: CheaperCard | null // the bank's own cheaper version
}

export type CheaperKind =
  | 'keep'
  | 'close'
  | 'better'
  | 'depends'
  | 'covered' // the person's cards already do what it does
  | 'bonus'

export type CheaperRow = {
  cardId: string
  name: string
  detail: string // "No fee · same bank"
  result: string | null // "$66 ahead"
  kind: FeeCheckKind
  ask: string | null // "Ask Citi if you can switch to it."
  offer: string | null
}

export type CheaperView = {
  title: string
  kind: CheaperKind
  line: string
  rows: CheaperRow[]
  counted: string | null
}

// "supermarket pick", from "supermarkets", or "drugstore pick", from
// "drugstores and pharmacies".
export function keptPickText(name: string): string {
  const [first = name] = name.split(/, | and /)
  return `${first.replace(/s$/, '')} pick`
}

function picksOf(
  catalog: Catalog,
  card: Card,
  a: Addition,
): CheaperCard['picks'] {
  const made = card.choices.filter(
    (c) => !c.automatic && (a.picks[c.id] ?? []).length > 0,
  )
  const every = (period: string) => made.some((c) => c.period === period)
  if (every('quarter')) return 'quarterly picks'
  if (every('month')) return 'monthly picks'
  for (const c of made) {
    const other = a.picks[c.id]?.find((o) => !(c.default ?? []).includes(o))
    if (c.period === 'until_changed' && other !== undefined)
      return keptPickText(pickName(catalog, card, c.id, other))
  }
  return null
}

// "Blue Cash Preferred", from "Amex Blue Cash Preferred".
function withoutBank(name: string, bank: string | null): string {
  if (bank === null) return name
  const called = shortCardName(`${bank} `)
    .trim()
    .replace(/ Bank$/, '')
  return name.startsWith(`${called} `) ? name.slice(called.length + 1) : name
}

type InPlaceOf = {
  wallet: Wallet
  spending?: Spending | null
  level: FeeCheckLevelId
  against: FeeCheckAgainst
}

// The year a cheaper card is weighed on in the held card's place: the
// section's dates, the cards left beside it, and its spending at that level
// with the held card's brand on top. Null for a card the person doesn't hold
// or with no annual fee.
export function yearInPlace(
  catalog: Catalog,
  card: Card,
  today: string,
  { wallet, spending: entered, level, against }: InPlaceOf,
) {
  const held = wallet.cards.find((h) => h.id === card.id)
  if (held === undefined || (card.annual_fee ?? 0) <= 0) return null
  // As the section counts the year: next to the person's cards from the
  // renewal, next to the no-fee card from today.
  const start = against === 'cards' ? (renewalDue(held, today) ?? today) : today
  const saved = walletForYear(catalog, wallet, start, today)
  const others =
    against === 'cards' ? saved.cards.filter((h) => h.id !== card.id) : []
  const base: Spending = entered ?? {
    lines: typicalSpendLines(catalog),
    typical: true,
  }
  const factor =
    level in SPENDING_LEVELS ? SPENDING_LEVELS[level as SpendingLevel] : 1
  const spending: Spending = {
    ...base,
    lines: base.lines.map((l) => ({ ...l, monthly: l.monthly * factor })),
  }
  const use = brandUse(
    catalog,
    card,
    spending,
    level in BRAND_LEVELS ? (level as BrandLevel) : undefined,
  )
  return {
    held,
    start,
    saved,
    others,
    lines: use?.lines ?? spending.lines,
    use,
    bags: (cardId: string) =>
      bagsInPlace(catalogOn(catalog, today), cardId, {
        use,
        spending,
        others,
        date: start,
      }).bags,
  }
}

// `level` and `against` are the fee section's as it shows them.
export function cheaperCardsBasis(
  catalog: Catalog,
  card: Card,
  today: string,
  given: InPlaceOf,
): CheaperBasis | null {
  const { level, against } = given
  const year = yearInPlace(catalog, card, today, given)
  if (year === null) return null
  const { held, start, saved, others, lines } = year
  const fee = card.annual_fee ?? 0
  const beside = besideWallet(
    catalog,
    { ...saved, cards: others },
    start,
    false,
  )

  const versions =
    (catalog.perks?.cheaper_versions ?? []).find((v) => v.card === card.id)
      ?.versions ?? []
  const open = openBonuses(beside.catalog, beside.wallet, today)
  const tried = simulateAdditions(
    beside.catalog,
    beside.wallet,
    lines,
    {
      filters: { ...ALL_PERSONAL_CARDS, business: card.business },
      memberships: saved.memberships,
      valuations: saved.valuations,
      start,
    },
    (c) =>
      c.network !== 'store' &&
      c.annual_fee !== undefined &&
      c.annual_fee < fee &&
      !saved.cards.some((h) => h.id === c.id) &&
      (versions.includes(c.id) ||
        cardRefusal(catalog, given.wallet, c.id, today) === null),
    openRun(beside.catalog, beside.wallet, lines, start, open),
  )
  const bank =
    catalog.issuers.find((i) => i.id === card.issuer)?.name ?? card.issuer
  const cheaper = tried.additions.flatMap((a): CheaperCard[] => {
    const c = catalog.cards.find((x) => x.id === a.cardId)
    if (c === undefined) return []
    const bags = year.bags(c.id)
    const added = Math.round(Math.max(0, a.extraRewards)) + bags
    return [
      {
        cardId: c.id,
        name: shortCardName(c.name),
        shortest: withoutBank(
          c.short_name ?? shortCardName(c.name),
          c.issuer === card.issuer ? bank : null,
        ),
        fee: Math.round(a.annualFee),
        net: added - Math.round(a.annualFee),
        bags,
        sameBank: c.issuer === card.issuer,
        picks: picksOf(catalog, c, a),
        offer: offerOf(catalog, given.wallet, c, today),
      },
    ]
  })
  // Stable, so cards that add the same keep the order simulations give them.
  cheaper.sort((a, b) => b.net - a.net || a.fee - b.fee)
  return {
    cardId: card.id,
    bank,
    level,
    against,
    start,
    finishing:
      bonusStatus(catalog, given.wallet, held, today)?.state === 'open',
    nightUnvalued: nightStates(catalog, saved.valuations, card, held).some(
      (n) => !n.skipped && n.worth === null,
    ),
    best: cheaper
      .filter((c, i) => c.net >= (i === 0 ? 1 : ABOUT_EVEN_DOLLARS))
      .slice(0, CHEAPER_CARDS_MAX),
    version: cheaper.find((c) => versions.includes(c.cardId)) ?? null,
  }
}

// The public offer today, unless the bank likely won't give it to this person.
function offerOf(
  catalog: Catalog,
  wallet: Wallet,
  card: Card,
  today: string,
): string | null {
  const offer = card.welcome_offer
  if (offer === undefined || !inEffect(offer, today)) return null
  if (offerEligibility(catalog, wallet, card.id, today).ineligible !== null)
    return null
  return offerShortTerms(
    withOfferDays(catalog, card.id, offer),
    currencyName(catalog, card.currency),
  )
}

const COUNTED =
  'Each cheaper card is counted the same way, at its regular fee, with its best picks and none of its credits.'
const NO_BETTER = 'No cheaper card beats it'

const compared = (net: number, best: number): 'keep' | 'close' | 'better' =>
  best - net >= ABOUT_EVEN_DOLLARS
    ? 'better'
    : net - best >= ABOUT_EVEN_DOLLARS
      ? 'keep'
      : 'close'

// `fee` is the section at the basis's own level and comparison, with the
// credits marked now.
export function cheaperCardsView(
  b: CheaperBasis,
  fee: FeeCheckView,
): CheaperView {
  const covered = fee.zero !== null
  const [first] = b.best
  const { version } = b
  const shown = covered
    ? []
    : version === null || b.best.some((c) => c.cardId === version.cardId)
      ? b.best
      : first === undefined
        ? []
        : [first]
  const cards =
    version === null || shown.some((c) => c.cardId === version.cardId)
      ? shown
      : [...shown, version]
  const rows = cards.map((c): CheaperRow => {
    const call = feeCall(c.net + c.fee, 0, c.fee, false)
    return {
      cardId: c.cardId,
      name: c.name,
      detail: [
        c.fee === 0 ? 'No fee' : `${wholeDollars(c.fee)} fee`,
        ...(c.sameBank ? ['same bank'] : []),
        ...(c.picks === null ? [] : [c.picks]),
      ].join(' · '),
      result: covered
        ? null
        : call.kind === 'even'
          ? 'About even'
          : `${wholeDollars(Math.abs(call.net))} ${call.net > 0 ? 'ahead' : 'short'}`,
      kind: call.kind,
      ask:
        c.cardId === version?.cardId && !b.finishing
          ? `Ask ${b.bank} if you can switch to it.`
          : null,
      offer:
        c.offer === null
          ? null
          : `New cardholders: ${c.offer}, not counted here.`,
    }
  })
  const [top] = cards
  const net = fee.covered - fee.fee
  const now = top === undefined ? 'keep' : compared(net, top.net)
  const marked =
    top === undefined
      ? 'keep'
      : compared(net + (fee.potential?.value ?? 0), top.net)
  const byNight = b.nightUnvalued && now !== 'keep'
  const kind: CheaperKind = b.finishing
    ? 'bonus'
    : covered
      ? 'covered'
      : marked !== now || byNight
        ? 'depends'
        : now
  const cheaper = top?.fee === 0 ? 'A no-fee card' : 'A cheaper card'
  const lines: Record<CheaperKind, string> = {
    bonus: 'Finish its welcome bonus first',
    covered: 'Nothing to replace',
    depends:
      marked !== now
        ? 'It depends on its credits'
        : 'It depends on its free night',
    better: `${cheaper} would do better`,
    close: 'A cheaper card does about as well',
    keep: NO_BETTER,
  }
  const view: CheaperView = {
    title: CHEAPER_TITLE,
    kind,
    line: lines[kind],
    rows,
    counted: rows.length === 0 ? null : COUNTED,
  }
  return cheaperWords(view) <= CHEAPER_WORDS_MAX
    ? view
    : {
        ...view,
        rows: rows.map((r, i) => ({
          ...r,
          name: cards[i]?.shortest ?? r.name,
        })),
      }
}

export const cheaperWords = (v: CheaperView): number =>
  cheaperCollapsed(v)
    .join(' ')
    .split(/\s+/)
    .filter((w) => w !== '·' && w !== '/').length

// The part with every row closed, a line at a time.
export const cheaperCollapsed = (v: CheaperView): string[] => [
  v.title,
  v.line,
  ...v.rows.flatMap((r) => [
    r.name,
    r.detail,
    ...(r.result === null ? [] : [r.result]),
  ]),
]
