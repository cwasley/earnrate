import {
  categoryResolution,
  resolveMerchantById,
} from '../merchants/resolve.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Merchant } from '../schema/merchant.ts'
import type { TravelSite } from '../schema/travel-sites.ts'
import type { Wallet } from '../schema/wallet.ts'
import {
  exploreCards,
  matchesFilters,
  topOf,
  type Exploration,
  type ExploreOptions,
} from './explore.ts'
import {
  effectiveMemberships,
  ifMemberLines,
  membershipsAssumed,
  membershipsThatCount,
  membershipUpgradeText,
  rowMembership,
} from './memberships.ts'
import { namedStore, onlyNetworksText, SHEET_SCOPE } from './text.ts'
import { usableAt } from './evaluate.ts'
import { namedByRule, siteBookings, siteReminder } from './travel-sites.ts'
import { bonusStatus } from './bonus.ts'
import { byEarning, EPSILON, isClose, type Earning } from './compare.ts'
import { periodKey } from './periods.ts'
import { ABROAD, recommend, rowWording, ruleConfidence } from './recommend.ts'
import { currencyValuation } from './valuation.ts'
import { checklist } from './checklist.ts'
import { membershipNotes, setupNotes } from './setup.ts'
import {
  allChargeAbroadText,
  brandOnlyAbroadText,
  brandOnlyText,
  capitalize,
  confidenceText,
  CREDITS_LEFT_OUT,
  currencyName,
  feeText,
  heldName,
  inOrder,
  listed,
  money,
  paymentNote,
  pct,
  pointValuesText,
  shortDate,
  possessive,
} from './text.ts'
import type { MerchantResolution, RankedCard, Recommendation } from './types.ts'

// `merchant` is a merchant id.
// `phrase` is the label mid-sentence, when lowercasing a category's label or
// keeping a store's name isn't it; `search` is what its quick pick searches
// for, when the label isn't it.
// `travel` makes a category row rank booking with each card's own travel
// site too (`travelSources`): `lodging` for hotels and stays, `flights` for
// flights (where a card's rate on all travel counts too). `category` is the
// direct booking it's named for, which its quick pick and pages use, so the
// row and its quick pick pick the same card.
export type CheatSheetItem = { phrase?: string; search?: string } & (
  | { label: string; category: string; travel?: 'lodging' | 'flights' }
  | { label: string; merchant: string }
)

const midSentence = (item: CheatSheetItem) =>
  item.phrase ?? ('merchant' in item ? item.label : item.label.toLowerCase())

// The everyday kinds of purchase: the cheat sheet's rows and the site's
// quick picks.
export const EVERYDAY_PURCHASES: CheatSheetItem[] = [
  { label: 'Groceries', category: 'grocery.supermarket' },
  { label: 'Dining', category: 'dining' },
  { label: 'Gas', category: 'gas' },
  { label: 'Amazon', merchant: 'amazon' },
  { label: 'Costco', merchant: 'costco' },
  {
    label: 'Flights & travel',
    category: 'travel.flights',
    travel: 'flights',
    phrase: 'flights and travel',
    search: 'Flights',
  },
  { label: 'Hotels', category: 'travel.hotels', travel: 'lodging' },
  {
    label: 'Streaming (Netflix)',
    merchant: 'netflix',
    phrase: 'streaming (Netflix)',
  },
  { label: 'Drugstores', category: 'drugstore' },
  { label: 'Everything else', category: 'other' },
]

// What a quick pick searches for: "Streaming (Netflix)" searches "Netflix",
// since streaming bonuses follow each issuer's list of services.
export const quickPickText = (item: CheatSheetItem) =>
  item.search ?? namedStore(item.label) ?? item.label

// What a travel row ranks: the direct bookings (the row's categories) and,
// after them, the travel-site bookings for the row (data/travel-sites.yaml:
// Hotels takes those that book hotels, Flights & travel those that book
// flights) that some card's rule pays at (`cardIds`' rules; every card's
// with null). The same as an answer for that kind of travel, so a row and
// its quick pick agree. A site no rule names earns what plain travel does,
// so it adds nothing.
export type TravelSource =
  | { kind: 'category'; id: string }
  | { kind: 'site'; merchant: Merchant; site: TravelSite }

export function travelSources(
  catalog: Catalog,
  travel: 'lodging' | 'flights',
  cardIds: readonly string[] | null,
): TravelSource[] {
  const kind = travel === 'lodging' ? 'travel.hotels' : 'travel.flights'
  const categories = catalog.categories
    .map((c) => c.id)
    .filter((id) => id === kind || id.startsWith(`${kind}.`))
  const named = catalog.cards
    .filter((c) => cardIds === null || cardIds.includes(c.id))
    .flatMap((c) => c.rules.flatMap((r) => r.match.merchants ?? []))
  const sites = siteBookings(catalog, kind).filter((b) =>
    namedByRule(catalog, named, b),
  )
  return [
    ...categories.map((id) => ({ kind: 'category' as const, id })),
    ...sites.map((b) => ({
      kind: 'site' as const,
      merchant: b.merchant,
      site: b.site,
    })),
  ]
}

// Where a row's purchase is made: a store, a kind of purchase, or a travel
// site's booking.
type RowSource = TravelSource | { kind: 'store'; id: string }

const itemSource = (item: CheatSheetItem): RowSource =>
  'merchant' in item
    ? { kind: 'store', id: item.merchant }
    : { kind: 'category', id: item.category }

function sourceResolution(
  catalog: Catalog,
  source: RowSource,
  label: string,
): MerchantResolution {
  const id = source.kind === 'site' ? source.merchant.id : source.id
  const found =
    source.kind === 'category'
      ? categoryResolution(catalog, id, null)
      : resolveMerchantById(catalog, id, null)
  if (!found) throw new Error(`unknown merchant '${id}' for ${label}`)
  return found
}

type Ranked = RankedCard & { network?: string }

// The source a travel row names: direct booking before a travel site at an
// equal return, then the answer's own tie order (`byEarning`, then card id),
// so a row and its quick pick name the same card.
function bestSource<F extends { source: RowSource; top: Ranked | undefined }>(
  catalog: Catalog,
  valuations: Wallet['valuations'],
  found: F[],
): F | undefined {
  const facts = (t: Ranked): Earning => {
    // Brand-only rewards away from their brand have no upside here.
    const range = t.brandOnly
      ? [0, 0]
      : currencyValuation(catalog, { valuations }, t.currency).range
    return {
      returnPct: t.effectiveReturnPct,
      upside: t.rate * (range?.[1] ?? t.centsPerUnit),
      rateReturnPct: t.rate * t.centsPerUnit,
      capped: t.capped,
      network:
        t.network ??
        catalog.cards.find((c) => c.id === t.cardId)?.network ??
        '',
    }
  }
  const order = (f: F) => (f.source.kind === 'site' ? 1 : 0)
  let best: F | undefined
  for (const f of found) {
    if (f.top === undefined) {
      best ??= f
      continue
    }
    if (best?.top === undefined) {
      best = f
      continue
    }
    // At an equal return, booking direct beats a travel site (no
    // site-only fine print), before the usual tie order.
    const [a, b] = [facts(f.top), facts(best.top)]
    const cmp =
      Math.abs(b.returnPct - a.returnPct) > EPSILON
        ? b.returnPct - a.returnPct
        : order(f) - order(best) ||
          byEarning(a, b) ||
          f.top.cardId.localeCompare(best.top.cardId)
    if (cmp < 0) best = f
  }
  return best
}

// The reminder under a row whose pick earns its rate only through a travel
// site, and the site's short name for small surfaces.
function siteOnly(
  source: RowSource | undefined,
): { reminder: string; via: string } | null {
  if (source?.kind !== 'site') return null
  return { reminder: siteReminder(source.site, null), via: source.site.site }
}

// "Visa only in-store." under a store's row when the store turns away a
// network some card in scope is on (every card's, with `cardIds` null).
function takesNote(
  catalog: Catalog,
  source: RowSource | undefined,
  cardIds: readonly string[] | null,
): string | null {
  if (source?.kind !== 'store') return null
  const m = resolveMerchantById(catalog, source.id, null)
  if (!m?.accepts) return null
  const turnedAway = catalog.cards.some(
    (card) =>
      (cardIds === null || cardIds.includes(card.id)) &&
      !card.only_at &&
      !usableAt(card, m, 'US'),
  )
  return turnedAway ? `${onlyNetworksText(m.accepts, m.channel)}.` : null
}

export type CheatSheetRow = {
  label: string
  cardId: string | null // null when none of the cards work there
  cardName: string | null // the checkout label when the wallet has one
  effectiveReturnPct: number | null
  matchedRule: string | null
  membership: string | null // the membership its rate needs
  note: string | null // the top card's first warning, e.g. a cap nearly used
  // The travel site its card's rate needs, by its short name ("Chase
  // Travel"), for surfaces with no room for the note's reminder.
  via?: string
  // Its card's rewards can be spent only at another brand: `short` is the
  // row's figure in place of "0%" (`rankedFigure`).
  brandOnly?: { short: string }
}

export type CheatSheet = {
  scope: 'wallet' | 'all cards' // whose cards each row picks from
  quarter: string // "Q4 2026"
  date: string
  rows: CheatSheetRow[]
  notes: string[] // what the wallet still needs: picks, activations, missing quarters
  // From every card: cards that need a membership the person hasn't given,
  // where they'd beat a row's card. "With a Sam's Club membership,
  // Sam's Club Mastercard earns 5% for gas."
  membersOnly: string[]
  // Once below the rows, for each row's card whose rewards can be spent
  // only at another brand: "REI Co-op Mastercard rewards can be spent only
  // at REI."
  brandOnly: string[]
  assumptions: string[]
}

// A row's card: the one that earns the most, even when a welcome bonus
// would take the pick for one purchase (the sheet is for the whole quarter),
// unless the card the answer picks for its bonus earns exactly as much.
function rowPick(rec: Recommendation): RankedCard | undefined {
  if (!rec.decision) return undefined
  const [first] = rec.ranked
  const bonus =
    rec.bonus?.cardId === rec.decision.cardId
      ? rec.ranked.find((r) => r.cardId === rec.decision?.cardId)
      : undefined
  return first &&
    bonus &&
    first.effectiveReturnPct - bonus.effectiveReturnPct < EPSILON
    ? bonus
    : first
}

type WalletSheetAnswer = {
  id: string
  row: CheatSheetRow
  country: string
  recommendation: Recommendation | undefined
  winner: RankedCard | undefined
}

type WalletSheetOptions = {
  today?: string
  values?: readonly string[]
  memberships?: readonly string[]
  previewRows?: number
}

// The best card in the wallet for each everyday kind of purchase on `date`,
// with caps, picks and activations as the wallet has them. Memberships the
// caller states itself aren't repeated; point values it names are
// marked as the person's saved ones.
export function cheatSheet(
  catalog: Catalog,
  wallet: Wallet,
  date: string,
  items: CheatSheetItem[] = EVERYDAY_PURCHASES,
  options: WalletSheetOptions = {},
) {
  return walletSheetAnswers(catalog, wallet, date, items, options).sheet
}

export function sheetWording(
  catalog: Catalog,
  wallet: Wallet,
  date: string,
  items = EVERYDAY_PURCHASES,
) {
  const { sheet, answers } = walletSheetAnswers(catalog, wallet, date, items)
  const rows = answers.map(({ row, recommendation: rec, winner: pick }) => {
    const card = catalog.cards.find((c) => c.id === row.cardId)
    const why = rec && pick && rowWording(catalog, rec.merchant, pick)
    const confidence =
      rec &&
      card &&
      ruleConfidence(
        catalog,
        rec.merchant,
        date,
        card,
        card.rules.find((r) => r.id === row.matchedRule),
      )
    return {
      ...row,
      conditions: [
        ...new Set([
          ...(row.note ? [row.note] : []),
          ...(why?.conditions ?? []),
        ]),
      ],
      rule: why?.rule ?? [],
      evidence: why?.evidence ?? null,
      confidence: confidence
        ? confidenceText(confidence, rec.merchant, catalog)
        : null,
    }
  })
  return {
    sheet,
    rows,
    subtitle: `${sheet.quarter} · Your cards · ${SHEET_SCOPE}`,
    bonus: answers.some(
      ({ row, recommendation }) =>
        recommendation?.bonus && recommendation.bonus.cardId !== row.cardId,
    )
      ? 'A single purchase may favor another card to help you reach a welcome bonus.'
      : null,
    assumptions: sheet.assumptions,
  }
}

export function walletSheetAnswers(
  catalog: Catalog,
  wallet: Wallet,
  date: string,
  items: CheatSheetItem[] = EVERYDAY_PURCHASES,
  options: WalletSheetOptions = {},
) {
  const today = options.today ?? date
  const held = effectiveMemberships(
    catalog,
    wallet.memberships,
    wallet.cards.map((c) => c.id),
  )
  const ranked: {
    phrase: string
    cards: RankedCard[]
    listed: string | undefined
  }[] = []
  const rank = (merchant: MerchantResolution) => {
    const rec = recommend(
      catalog,
      wallet,
      {
        merchant: merchant.input,
        amount: null,
        channel: null,
        date,
        country: 'US',
      },
      merchant,
      { credits: false, today },
    )
    return { rec, cards: rec.ranked, top: rowPick(rec) }
  }
  const answers = items.map((item): WalletSheetAnswer => {
    const sources: RowSource[] =
      'category' in item && item.travel !== undefined
        ? travelSources(
            catalog,
            item.travel,
            wallet.cards.map((c) => c.id),
          )
        : [itemSource(item)]
    const found = sources.map((source) => ({
      source,
      ...rank(sourceResolution(catalog, source, item.label)),
    }))
    const best = bestSource(catalog, wallet.valuations, found) ?? found[0]
    const top = best?.top
    const site = top ? siteOnly(best.source) : null
    const takes = takesNote(
      catalog,
      best?.source,
      wallet.cards.map((c) => c.id),
    )
    ranked.push({
      phrase: midSentence(item),
      cards: best?.cards ?? [],
      listed: top?.cardId,
    })
    const row: CheatSheetRow = {
      label: item.label,
      cardId: top?.cardId ?? null,
      cardName: top ? (top.checkoutLabel ?? top.cardName) : null,
      effectiveReturnPct: top?.effectiveReturnPct ?? null,
      matchedRule: top?.matchedRule ?? null,
      membership: rowMembership(
        catalog,
        top?.cardId ?? null,
        top?.matchedRule ?? null,
      ),
      note:
        [takes ?? undefined, site?.reminder, top?.warnings[0]]
          .filter((t) => t !== undefined)
          .join(' ') || null,
      ...(site ? { via: site.via } : {}),
      ...(top?.brandOnly ? { brandOnly: { short: top.brandOnly.short } } : {}),
    }
    return {
      id:
        'merchant' in item
          ? `merchant:${item.merchant}`
          : `category:${item.category}`,
      row,
      country: 'US',
      recommendation: best?.rec,
      winner: top,
    }
  })
  const abroad = abroadRow(catalog, wallet, date, today)
  answers.push({
    id: 'abroad',
    row: abroad.row,
    country: ABROAD,
    recommendation: abroad.rec,
    winner: abroad.top,
  })
  const rows = answers.map(({ row }) => row)
  ranked.push({
    phrase: ABROAD_PHRASE,
    cards: abroad.rec.ranked,
    listed: abroad.row.cardId ?? undefined,
  })
  const bonuses = wallet.cards.flatMap((held) => {
    const status = bonusStatus(catalog, wallet, held, date)
    if (status?.state !== 'open' || status.remaining === null) return []
    const name = heldName(catalog, held)
    // Rows that name the bonus card, where it matches the row's card, or
    // where it's close to it (as single answers mention it).
    const named: string[] = []
    const matches: string[] = []
    const near: string[] = []
    for (const { phrase, cards, listed: rowCard } of ranked) {
      const best = cards[0]?.effectiveReturnPct
      const own = cards.find((c) => c.cardId === held.id)?.effectiveReturnPct
      if (best === undefined || own === undefined) continue
      if (rowCard === held.id) named.push(phrase)
      else if (best - own < EPSILON) matches.push(phrase)
      else if (isClose(own, best)) near.push(phrase)
    }
    // Rows in the table's order; on most rows, the few it isn't listed on.
    const rest = ranked.map((r) => r.phrase).filter((p) => !named.includes(p))
    const most = rest.length <= 3 && named.length > rest.length * 2
    const listedOn =
      rest.length === 0
        ? 'every row'
        : most
          ? `every row but ${inOrder(rest)}`
          : inOrder(named)
    const places = named.length + matches.length + near.length
    const useIt =
      named.length > 0 && matches.length + near.length === 0 && most
        ? `use it everywhere${rest.length === 0 ? '' : ' else'}`
        : `${places === 1 ? "that's the place" : 'those are the places'} to use it`
    const where = [
      ...(named.length > 0 ? [`is the listed card on ${listedOn}`] : []),
      ...(matches.length > 0
        ? [`matches the listed card on ${inOrder(matches)}`]
        : []),
      ...(near.length > 0
        ? [`comes within a percentage point on ${inOrder(near)}`]
        : []),
    ]
    return [
      `Working on ${possessive(name)} welcome bonus: ${money(status.remaining)} more by ${shortDate(status.deadline ?? date)}. ${
        where.length > 0
          ? `It ${where.join(' and ')}, so ${useIt}.`
          : 'It trails the listed cards everywhere, so use it on everyday spending only as needed to reach the bonus.'
      }`,
    ]
  })
  // Picks and activations as the to-do list says them, with dates.
  const todo = checklist(catalog, wallet, date).filter(
    (i) => i.kind === 'pick' || i.kind === 'activate',
  )
  const notes = [
    ...new Set([
      ...bonuses,
      ...todo.map((i) => i.text),
      ...membershipNotes(catalog, wallet),
      ...wallet.cards.flatMap((held) =>
        setupNotes(catalog, wallet, held, date)
          .filter(
            (n) =>
              n.kind !== 'pick' &&
              n.kind !== 'activation' &&
              n.kind !== 'membership',
          )
          .map((n) => n.text),
      ),
    ]),
  ]
  const paying = paymentNote(
    wallet.cards.flatMap((held) => {
      const card = catalog.cards.find((c) => c.id === held.id)
      return card ? [{ name: held.checkout_label ?? card.name, card }] : []
    }),
  )
  if (paying !== null) notes.push(paying)
  const [year, q] = (periodKey('quarter', date, null) ?? '').split('-')
  const brandOnly = (entries: typeof ranked) =>
    brandOnlyLines(
      catalog,
      entries.flatMap((r) =>
        r.cards.filter((c) => r.listed === undefined || c.cardId === r.listed),
      ),
    )
  const sheet: CheatSheet & { previewBrandOnly?: string[] } = {
    scope: 'wallet',
    quarter: `${q ?? ''} ${year ?? ''}`,
    date,
    rows,
    notes,
    membersOnly: [],
    brandOnly: brandOnly(ranked),
    ...(options.previewRows === undefined
      ? {}
      : { previewBrandOnly: brandOnly(ranked.slice(0, options.previewRows)) }),
    assumptions: sheetAssumptions(
      catalog,
      [
        ...ranked.flatMap((r) => r.cards.slice(0, 1)),
        ...(abroad.top ? [abroad.top] : []),
      ],
      membershipsThatCount(
        catalog,
        held,
        rows.flatMap((r) => (r.membership === null ? [] : [r.membership])),
      ),
      true,
      options,
      held,
    ),
  }
  return { sheet, answers }
}

// What the rows counted: the memberships, and the point values of the
// cards they pick. From the person's own cards, `memberships` are the ones
// a row needs, of those they have (`held`): when they have some but no row
// needs one, nothing is said.
function sheetAssumptions(
  catalog: Catalog,
  picked: { currency: string; centsPerUnit: number }[],
  memberships: string[],
  own: boolean,
  stated: { values?: readonly string[]; memberships?: readonly string[] } = {},
  held: readonly string[] = [],
): string[] {
  const values = pointValuesText(catalog, picked, stated.values)
  const said = stated.memberships ?? []
  const counted = memberships.filter((m) => !said.includes(m))
  const quiet = own && counted.length === 0 && held.length > 0
  return [
    CREDITS_LEFT_OUT,
    ...(quiet ? [] : [membershipsAssumed(catalog, counted, own)]),
    ...(values === null ? [] : [values]),
  ]
}

const ABROAD_LABEL = 'Abroad'
const ABROAD_PHRASE = 'spending abroad'

// Everyday spending outside the U.S., after each card's foreign transaction
// fee.
export function abroadRow(
  catalog: Catalog,
  wallet: Wallet,
  date: string,
  today: string,
): {
  rec: Recommendation
  row: CheatSheetRow
  top: RankedCard | undefined
} {
  const merchant = categoryResolution(catalog, 'other', null)
  const rec = recommend(
    catalog,
    wallet,
    {
      merchant: merchant.input,
      amount: null,
      channel: null,
      date,
      country: ABROAD,
    },
    merchant,
    { credits: false, today },
  )
  const top = rowPick(rec)
  const knownFee = (id: string) =>
    catalog.cards.find((c) => c.id === id)?.foreign_transaction_fee ?? 0
  const allCharge =
    rec.ranked.length > 0 && rec.ranked.every((r) => knownFee(r.cardId) > 0)
  return {
    rec,
    row: {
      label: ABROAD_LABEL,
      cardId: top?.cardId ?? null,
      cardName: top ? (top.checkoutLabel ?? top.cardName) : null,
      effectiveReturnPct: top?.effectiveReturnPct ?? null,
      matchedRule: top?.matchedRule ?? null,
      membership: rowMembership(
        catalog,
        top?.cardId ?? null,
        top?.matchedRule ?? null,
      ),
      note:
        allCharge && top?.foreignFee
          ? allChargeAbroadText(top.foreignFee, top.effectiveReturnPct)
          : (brandOnlyAbroadText(catalog, top, rec.ranked) ??
            top?.warnings[0] ??
            null),
      ...(top?.brandOnly ? { brandOnly: { short: top.brandOnly.short } } : {}),
    },
    top,
  }
}

// The best card earnrate knows for each everyday kind of purchase, for
// someone who hasn't named any cards. Each row's note says what the card
// costs or needs.
export function catalogCheatSheet(
  catalog: Catalog,
  date: string,
  options: ExploreOptions,
  items: CheatSheetItem[] = EVERYDAY_PURCHASES,
): CheatSheet {
  const beaten: { phrase: string; r: Exploration }[] = []
  const explore = (source: RowSource, label: string) =>
    exploreCards(
      catalog,
      source.kind === 'category'
        ? {
            merchant: null,
            category: source.id,
            amount: null,
            channel: null,
            date,
          }
        : {
            merchant:
              resolveMerchantById(
                catalog,
                source.kind === 'site' ? source.merchant.id : source.id,
                null,
              )?.resolvedName ?? label,
            category: null,
            amount: null,
            channel: null,
            date,
          },
      options,
    )
  const rows = items.map((item): CheatSheetRow => {
    const sources: RowSource[] =
      'category' in item && item.travel !== undefined
        ? travelSources(catalog, item.travel, null)
        : [itemSource(item)]
    const found = sources.map((source) => {
      const r = explore(source, item.label)
      return { source, r, top: r.ranked[0] }
    })
    const best = bestSource(catalog, options.valuations, found) ?? found[0]
    const site = siteOnly(best?.source)
    const takes = takesNote(catalog, best?.source, null)
    if (best) beaten.push({ phrase: midSentence(item), r: best.r })
    const top = best?.top
    const fee = top ? `${capitalize(feeText(top))}.` : null
    const upgrade = top
      ? membershipUpgradeText(catalog, top.withMembership)
      : null
    return {
      label: item.label,
      cardId: top?.cardId ?? null,
      cardName: top?.cardName ?? null,
      effectiveReturnPct: top?.effectiveReturnPct ?? null,
      matchedRule: top?.matchedRule ?? null,
      membership: top?.requirements.membership ?? null,
      note: top
        ? [
            upgrade === null ? null : `${upgrade}.`,
            takes,
            site?.reminder ?? null,
            fee,
            ...top.conditions,
          ]
            .filter((n) => n !== null)
            .join(' ')
        : null,
      ...(top && site ? { via: site.via } : {}),
    }
  })
  const abroadExplored = exploreCards(
    catalog,
    {
      merchant: null,
      category: 'other',
      amount: null,
      channel: null,
      date,
      country: ABROAD,
    },
    options,
  )
  beaten.push({ phrase: ABROAD_PHRASE, r: abroadExplored })
  const abroad = abroadExplored.ranked[0]
  rows.push({
    label: ABROAD_LABEL,
    cardId: abroad?.cardId ?? null,
    cardName: abroad?.cardName ?? null,
    effectiveReturnPct: abroad?.effectiveReturnPct ?? null,
    matchedRule: abroad?.matchedRule ?? null,
    membership: abroad?.requirements.membership ?? null,
    note: abroad
      ? [`${capitalize(feeText(abroad))}.`, ...abroad.conditions].join(' ')
      : null,
  })
  const [year, q] = (periodKey('quarter', date, null) ?? '').split('-')
  return {
    scope: 'all cards',
    quarter: `${q ?? ''} ${year ?? ''}`,
    date,
    rows,
    notes: [
      paymentNote(
        catalog.cards
          .filter((card) => matchesFilters(card, options.filters))
          .map((card) => ({ name: card.name, card })),
      ),
    ].filter((n) => n !== null),
    membersOnly: membersOnlyRows(catalog, beaten),
    brandOnly: [],
    assumptions: sheetAssumptions(
      catalog,
      beaten.flatMap(({ r }) => r.ranked.slice(0, 1)),
      options.memberships,
      false,
      { values: options.savedValues ?? [] },
    ),
  }
}

// One line for each brand-only currency the rows' cards earn, and on a row
// that names no card, the cards it ranked (it names none because their
// rewards are spendable only at their brands).
function brandOnlyLines(catalog: Catalog, picked: RankedCard[]): string[] {
  const lines = new Map<string, string>()
  for (const r of picked)
    if (r.brandOnly && !lines.has(r.currency))
      lines.set(
        r.currency,
        brandOnlyText(currencyName(catalog, r.currency), r.brandOnly.where),
      )
  return [...lines.values()]
}

// Each members-only card that beats a row's card, with the rows it beats
// at one rate together: "Verizon Visa Card, 4% for groceries and gas".
function membersOnlyRows(
  catalog: Catalog,
  rows: { phrase: string; r: Exploration }[],
): string[] {
  const found = new Map<
    string,
    { membership: string; card: string; rate: string; phrases: string[] }
  >()
  for (const { phrase, r } of rows) {
    for (const e of topOf(r, 1, true).membersOnly) {
      const rate = pct(e.effectiveReturnPct)
      const key = `${e.cardId} ${rate}`
      const entry = found.get(key) ?? {
        membership: e.needsMembership ?? '',
        card: e.cardName,
        rate,
        phrases: [],
      }
      entry.phrases.push(phrase)
      found.set(key, entry)
    }
  }
  // One card's rates share its line: "Costco Anywhere Visa Card by Citi,
  // 4% for gas and 3% for travel".
  const byCard = new Map<string, { membership: string; parts: string[] }>()
  for (const f of found.values()) {
    const entry = byCard.get(f.card) ?? { membership: f.membership, parts: [] }
    entry.parts.push(`${f.rate} for ${listed(f.phrases)}`)
    byCard.set(f.card, entry)
  }
  return ifMemberLines(
    catalog,
    [...byCard].map(([card, { membership, parts }]) => ({
      membership,
      text: `${card} earns ${listed(parts)}`,
    })),
  )
}
