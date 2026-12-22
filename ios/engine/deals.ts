// Deals as the iPhone app shows them: beside an answer, in their own list, on
// My wallet and to Siri. The app keeps the file; every rule and word is
// src/engine/deals.ts.
import { bonusStatus } from '../../src/engine/bonus.ts'
import {
  byEnd,
  channelOnly,
  DEAL_BANKS,
  DEAL_CURRENT_DAYS,
  DEAL_SOON_DAYS,
  dealAmount,
  dealBack,
  dealEnds,
  dealLasts,
  dealsAt,
  dealsFile,
  dealState,
  dealWith,
  dealWords,
  isAdded,
  isMarkedAdded,
  keepDealCards,
  mergeDeals,
  quotedTerms,
  squeezed,
  sureDeal,
  sureDealWords,
  WITH_DEAL,
  WITHOUT_DEAL,
  type DealBank,
  type DealHere,
  type DealsFile,
  type DealsMerge,
  type DealsQuery,
  type DealWords,
  type SavedDeal,
} from '../../src/engine/deals.ts'
import { daysBetween } from '../../src/engine/periods.ts'
import {
  costsBelowZero,
  lowerFirst,
  monthDay,
  notEverywhereText,
  pct,
  shortCardName,
} from '../../src/engine/text.ts'
import type { Channel, Recommendation } from '../../src/engine/types.ts'
import {
  findMerchant,
  normalizeMerchantName,
} from '../../src/merchants/resolve.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'

export type DealCard<Art> = {
  id: string
  name: string
  narrowName: string
  art: Art
}
type CardNamer<Art> = (id: string) => DealCard<Art>

let last: { text: string; file: DealsFile | null } | null = null

// The app sends its whole deals file with every question, and checking one is
// slow on a phone. The same text always reads the same, so the last one's
// result is kept; its text is compared whole.
export function savedDeals(raw: unknown): DealsFile | null {
  const text = JSON.stringify(raw ?? null)
  if (last?.text !== text) last = { text, file: dealsFile(raw) }
  return last.file
}

export type DealRow<Art> = Omit<DealWords, 'worked'> & {
  key: string // for `editDeal`; never shown
  bank: DealBank
  card: DealCard<Art>
  // A second deal's short row: "$5 back on $25", then "Not added · Ends Jan
  // 30 · Terms apply", null for one it had.
  amount: string
  brief: string | null
  had: boolean // the dashed box, in the past tense
  terms: string | null // the bank's own words, quoted, when they can't all be read
}

export type AnswerDeals<Art> = {
  // A sure deal, in the pick's place. `pick` in the answer is still the pick.
  lead: {
    key: string
    label: string // "With your deal"
    card: DealCard<Art>
    figure: string // "$10 back"
    status: 'Added'
    line: string // "Added. $62 meets the $50 minimum. Ends Fri."
    // Callouts not to show: the one naming this card as what to use if the
    // pick is declined.
    hides: string[]
    without: {
      label: string // "Without the deal"
      card: DealCard<Art>
      rate: string // "1.5% back"
      earned: string | null // "about $0.93"
    }
  } | null
  rows: DealRow<Art>[]
  worked: string[] // lines for How this is worked out
}

type StoreAsked = {
  names: readonly string[]
  // The search box's whole text, and the amount with none read out of it: a
  // store earnrate doesn't know can end in a number ("Studio 54").
  whole: string
  chosenAmount: number | null
  amount: number | null
}

const heldOf = (catalog: Catalog, wallet: Wallet | null) => {
  const known = new Set(catalog.cards.map((c) => c.id))
  return new Set(
    wallet?.cards.map((c) => c.id).filter((id) => known.has(id)) ?? [],
  )
}

const CRUISES = ['travel.cruise', 'cruise_onboard', 'cruise_excursion']
const isCruise = (
  catalog: Catalog,
  { merchantId, category }: Recommendation['merchant'],
) =>
  CRUISES.includes(category) ||
  (merchantId !== null &&
    findMerchant(catalog, merchantId)?.category === 'travel.cruise')

const briefOf = (h: DealHere, terms: string | null, today: string) =>
  [
    ADDED_WORDS[addedState(h)],
    channelOnly(h.deal),
    ...dealLasts(h.deal, today),
    terms === null ? null : 'Terms apply',
  ]
    .filter((x) => x !== null)
    .join(' · ')

// What the saved deals add beside one answer from the person's own cards, or
// null when they add nothing.
export function answerDeals<Art>(
  catalog: Catalog,
  saved: unknown,
  wallet: Wallet,
  rec: Recommendation,
  at: StoreAsked & {
    today: string
    country: string
    channel: Channel | null
    detail: string | null // the pick's own figure, as the answer shows it
    card: CardNamer<Art>
  },
): AnswerDeals<Art> | null {
  const file = savedDeals(saved)
  // The banks' deals are for purchases in the U.S.
  if (file === null || at.country !== 'US' || isCruise(catalog, rec.merchant))
    return null
  const pickId = rec.decision?.cardId ?? null
  const top = rec.ranked.find((r) => r.cardId === pickId)
  const query: DealsQuery = {
    names: at.names,
    merchant: rec.merchant,
    held: heldOf(catalog, wallet),
    today: at.today,
    pickId,
    amount: at.amount,
    channel: at.channel,
  }
  let amount = at.amount
  let here = dealsAt(catalog, file, query)
  if (here.length === 0 && at.amount !== at.chosenAmount) {
    amount = at.chosenAmount
    here = dealsAt(catalog, file, { ...query, names: [at.whole], amount })
  }
  if (here.length === 0) return null

  const held = wallet.cards.find((c) => c.id === pickId)
  const bonus = held
    ? bonusStatus(catalog, wallet, held, at.today)?.state
    : undefined
  const sure =
    top === undefined || amount !== at.amount
      ? null
      : sureDeal(here, {
          today: at.today,
          pickId,
          ranked: rec.ranked,
          forBonus:
            rec.bonus !== null || bonus === 'open' || bonus === 'incomplete',
          uncounted:
            rec.merchant.bookedThrough !== undefined ||
            top.through !== undefined ||
            rec.taxNet !== null ||
            rec.balance !== null ||
            rec.creditLead !== null,
        })
  const rate =
    top === undefined ||
    top.brandOnly ||
    top.leadsOnCredit ||
    rec.taxNet ||
    costsBelowZero(top.effectiveReturnPct)
      ? null
      : pct(top.effectiveReturnPct)

  const words = here
    .filter((h) => h.deal !== sure?.deal)
    .map((h) => {
      const card = at.card(h.deal.cardId)
      const { worked, ...said } = dealWords(
        // Under a deal in the pick's place, "Plus" would add to that deal.
        { ...h, onPick: h.onPick && sure === null },
        { card: card.name, today: at.today, rate },
      )
      const terms =
        h.deal.unclear && h.deal.terms !== null && h.state !== 'had'
          ? quotedTerms(h.deal.terms)
          : null
      const row: DealRow<Art> = {
        key: h.deal.key,
        bank: h.deal.bank,
        card,
        ...said,
        amount: dealAmount(h.deal),
        had: h.state === 'had',
        brief: h.state === 'had' ? null : briefOf(h, terms, at.today),
        terms,
      }
      return { row, worked }
    })
  const lead =
    sure === null || top === undefined || amount === null
      ? null
      : leadOf(sure, at.card, {
          pickId: top.cardId,
          detail: at.detail ?? '',
          amount,
          today: at.today,
          hides: rec.warnings.filter(namesAsBackup(rec, sure.deal.cardId)),
        })
  return {
    lead: lead?.lead ?? null,
    rows: words.map((w) => w.row),
    worked: [...(lead ? [lead.worked] : []), ...words.map((w) => w.worked)],
  }
}

function namesAsBackup(rec: Recommendation, cardId: string) {
  const card = rec.ranked.find((r) => r.cardId === cardId)
  if (card === undefined) return () => false
  const name = card.checkoutLabel ?? shortCardName(card.cardName)
  const [before = '', after = ''] = notEverywhereText('\u0000', name).split(
    '\u0000',
  )
  return (warning: string) =>
    warning.startsWith(before) && warning.endsWith(after)
}

function leadOf<Art>(
  sure: DealHere & { dollars: number },
  card: CardNamer<Art>,
  at: {
    pickId: string
    detail: string
    amount: number
    today: string
    hides: string[]
  },
) {
  const own = card(sure.deal.cardId)
  const pick = card(at.pickId)
  const { figure, line, worked } = sureDealWords(sure, {
    card: own.name,
    pick: pick.name,
    amount: at.amount,
    today: at.today,
  })
  const [rate = '', ...rest] = at.detail.split(', ')
  return {
    lead: {
      key: sure.deal.key,
      label: WITH_DEAL,
      card: own,
      figure,
      status: 'Added' as const,
      line,
      hides: at.hides,
      without: {
        label: WITHOUT_DEAL,
        card: pick,
        rate,
        earned: rest.length === 0 ? null : rest.join(', '),
      },
    },
    worked,
  }
}

// Whether a saved deal is at the store asked, on any card and however the
// purchase is paid. The name alone is enough here: a store named like a kind
// of purchase ("The Wine Store") shows no deal, and a hidden deal shows none.
export const dealNamed = (
  catalog: Catalog,
  saved: unknown,
  at: Pick<DealsQuery, 'names' | 'merchant' | 'today'>,
): boolean => {
  const file = savedDeals(saved)
  if (file === null) return false
  const asked = new Set(at.names.map(squeezed).filter((n) => n !== ''))
  return (
    file.deals.some(
      (d) => asked.has(squeezed(d.store)) && dealState(d, at.today) !== 'gone',
    ) ||
    dealsAt(catalog, file, {
      ...at,
      held: new Set(file.deals.map((d) => d.cardId)),
    }).length > 0
  )
}

// ---------------------------------------------------------------------------
// Saving a share

export type DealsSaved =
  | Extract<DealsMerge, { ok: true }>
  // 'card' is one that isn't in the wallet, or is another bank's.
  | { ok: false; reason: Extract<DealsMerge, { ok: false }>['reason'] | 'card' }

export function saveShare(
  catalog: Catalog,
  wallet: Wallet | null,
  request: {
    deals: unknown
    share: unknown
    cardId: string
    readOn: string
    today: string
  },
): DealsSaved {
  const { cardId, readOn, today, share } = request
  const issuer = catalog.cards.find((c) => c.id === cardId)?.issuer
  const bank = (share as { bank?: unknown } | null | undefined)?.bank
  if (
    issuer === undefined ||
    !heldOf(catalog, wallet).has(cardId) ||
    issuer !== bank
  )
    return { ok: false, reason: 'card' }
  return mergeDeals(request.deals, share, { cardId, readOn, today })
}

export function keepHeldDeals(
  wallet: Pick<Wallet, 'cards'>,
  saved: unknown,
): DealsFile | null {
  const file = dealsFile(saved)
  return file === null
    ? null
    : keepDealCards(file, new Set(wallet.cards.map((c) => c.id)))
}

// ---------------------------------------------------------------------------
// The Deals page and My wallet's block

export type DealsFilter = 'all' | 'added' | 'soon' | DealBank

export type DealListRow<Art> = {
  key: string
  store: string // also what a tap asks
  card: DealCard<Art>
  amount: string // "$10 back on $50"
  added: boolean
  marked: boolean // added only by the person's word: "Not added" takes it back
  detail: string | null // "Ends Fri", after "Added · " when added
  had: boolean
}

export type DealsScreen<Art> = {
  count: number
  // My wallet's two added deals ending soonest: "$10 back", "ends Fri".
  soon: {
    key: string
    store: string
    card: DealCard<Art>
    amount: string
    ends: string
  }[]
  // The last time any page was read. `due` once that's a month ago.
  updated: { day: string; text: string; from: string; due: boolean } | null
  filters: { id: DealsFilter; label: string; on: boolean }[]
  rows: DealListRow<Art>[]
  empty: string | null
  // Every held card of the three banks, for the update sheet.
  banks: {
    bank: DealBank
    name: string
    cards: {
      card: DealCard<Art>
      count: number
      read: { day: string; text: string; full: boolean } | null
    }[]
  }[]
}

const SOON_SHOWN = 2
const BANK_IDS: DealBank[] = ['amex', 'chase', 'usbank']

const lastRead = (file: DealsFile, cardId?: string) =>
  file.reads
    .filter((r) => cardId === undefined || r.cardId === cardId)
    .reduce<DealsFile['reads'][number] | null>(
      (last, r) => (last !== null && last.day >= r.day ? last : r),
      null,
    )

const readOn = (day: string) => monthDay(day.slice(5))

export function dealsScreen<Art>(
  catalog: Catalog,
  wallet: Wallet | null,
  file: DealsFile,
  at: {
    today: string
    filter: DealsFilter
    query: string
    card: CardNamer<Art>
  },
): DealsScreen<Art> {
  const { today } = at
  const held = heldOf(catalog, wallet)
  const shown = file.deals.filter(
    (d) => !d.hidden && held.has(d.cardId) && dealState(d, today) !== 'gone',
  )
  const current = shown.filter((d) => dealState(d, today) === 'current')
  const endsSoon = (d: SavedDeal) =>
    d.ends !== null && daysBetween(today, d.ends.date) < DEAL_SOON_DAYS
  const asked = normalizeMerchantName(at.query)
  const found = (d: SavedDeal) =>
    asked === '' || ` ${normalizeMerchantName(d.store)}`.includes(` ${asked}`)
  const listed = {
    all: shown,
    added: current.filter(isAdded),
    soon: current.filter(endsSoon),
  }
  const chosen =
    at.filter === 'all' || at.filter === 'added' || at.filter === 'soon'
      ? listed[at.filter]
      : shown.filter((d) => d.bank === at.filter)
  const rows = chosen
    .filter(found)
    .sort(
      at.filter === 'added' || at.filter === 'soon'
        ? byEnd
        : (a, b) => a.store.localeCompare(b.store) || byEnd(a, b),
    )
  const last = lastRead(file)
  return {
    count: current.length,
    soon: listed.added
      .filter((d) => d.ends !== null)
      .sort(byEnd)
      .slice(0, SOON_SHOWN)
      .map((d) => ({
        key: d.key,
        store: d.store,
        card: at.card(d.cardId),
        amount: dealBack(d),
        ends: lowerFirst(dealEnds(d, today) ?? ''),
      })),
    updated:
      last === null
        ? null
        : {
            day: last.day,
            text: `Updated ${readOn(last.day)}`,
            from: `From ${readOn(last.day)}`,
            due: daysBetween(last.day, today) >= DEAL_CURRENT_DAYS,
          },
    filters: [
      { id: 'all' as const, label: 'All' },
      { id: 'added' as const, label: 'Added' },
      { id: 'soon' as const, label: 'Ends soon' },
      ...BANK_IDS.filter((b) => shown.some((d) => d.bank === b)).map((id) => ({
        id,
        label: DEAL_BANKS[id],
      })),
    ].map((f) => ({ ...f, on: f.id === at.filter })),
    rows: rows.map((d) => {
      const had = dealState(d, today) === 'had'
      return {
        key: d.key,
        store: d.store,
        card: at.card(d.cardId),
        amount: dealAmount(d),
        added: !had && isAdded(d),
        marked: !had && isMarkedAdded(d),
        detail: had ? `From ${readOn(d.seen)}` : dealEnds(d, today),
        had,
      }
    }),
    empty:
      rows.length > 0
        ? null
        : at.query.trim() !== ''
          ? `No deals saved for ${at.query.trim()}.`
          : 'No deals here.',
    banks: BANK_IDS.flatMap((bank) => {
      const cards = catalog.cards
        .filter((c) => c.issuer === bank && held.has(c.id))
        .map((c) => {
          const read = lastRead(file, c.id)
          return {
            card: at.card(c.id),
            count: current.filter((d) => d.cardId === c.id).length,
            read:
              read === null
                ? null
                : { day: read.day, text: readOn(read.day), full: read.full },
          }
        })
      return cards.length === 0 ? [] : [{ bank, name: DEAL_BANKS[bank], cards }]
    }),
  }
}

// ---------------------------------------------------------------------------
// Siri

export type SpokenDeals<Art> = {
  title: string
  say: string
  rows: {
    card: DealCard<Art>
    figure: string // "10%", "$5"
    detail: string // "Not added · Ends Jan 30"
  }[]
  empty: { title: string; detail: string | null } | null
}

type AddedState = 'added' | 'not' | 'unknown'
const addedState = (h: DealHere): AddedState =>
  h.added ? 'added' : h.deal.pageAdded === false ? 'not' : 'unknown'
const ADDED_WORDS: Record<AddedState, string> = {
  added: 'Added',
  not: 'Not added',
  unknown: "Check it's added",
}
const SAID_IN_LIST: Record<AddedState, string> = {
  added: ', already added',
  not: ', not added yet',
  unknown: ", but check it's added",
}

const COUNTS = ['none', 'one', 'two', 'three', 'four', 'five', 'six']
const SPOKEN = 3

export function spokenDeals<Art>(
  catalog: Catalog,
  wallet: Wallet | null,
  file: DealsFile,
  at: {
    title: string
    names: readonly string[]
    merchant: Recommendation['merchant']
    today: string
    card: CardNamer<Art>
  },
): SpokenDeals<Art> {
  const { title, today } = at
  const here = isCruise(catalog, at.merchant)
    ? []
    : dealsAt(catalog, file, {
        names: at.names,
        merchant: at.merchant,
        held: heldOf(catalog, wallet),
        today,
      })
  const now = here.filter((h) => h.state === 'current')
  const [had] = here.filter((h) => h.state === 'had')
  const last = lastRead(file)
  if (now.length === 0)
    return {
      title,
      say:
        had !== undefined
          ? `None right now for ${title}. You had ${dealWith(had.deal, at.card(had.deal.cardId).name)} on ${readOn(had.deal.seen)}. See if it's still there.`
          : last === null
            ? 'No deals saved yet. Add them from My wallet in earnrate.'
            : `None saved for ${title}. You last updated on ${readOn(last.day)}.`,
      rows: [],
      empty: {
        title: had ? 'No current deals' : 'No deals saved',
        detail: last === null ? null : `Updated ${readOn(last.day)}`,
      },
    }
  const spoken = now.slice(0, SPOKEN)
  const states = new Set(spoken.map(addedState))
  const [state] = states
  const alike = states.size === 1
  const said = spoken.map((h) => {
    const only = channelOnly(h.deal)
    return `${dealWith(h.deal, at.card(h.deal.cardId).name)}${only ? `, ${lowerFirst(only)}` : ''}${alike ? '' : SAID_IN_LIST[addedState(h)]}`
  })
  // Several, or in different states, are a sentence each, for the ear.
  const lines =
    said.length === 2 && alike ? said.join(', and ') : said.join('. ')
  const [first] = spoken
  const bank = first ? DEAL_BANKS[first.deal.bank] : ''
  const count = Math.min(spoken.length, 3) - 1
  const after =
    !alike || state === undefined
      ? ''
      : ({
          added: ["It's added.", 'Both are added.', "They're all added."],
          not: [
            `Add it in ${bank} first.`,
            'Add either one first.',
            'Add the one you want first.',
          ],
          unknown: [
            `Check it's added in ${bank}.`,
            "Check they're added first.",
            "Check they're added first.",
          ],
        }[state][count] ?? '')
  const more = now.length - spoken.length
  return {
    title,
    say: [
      `Yes, ${COUNTS[now.length] ?? String(now.length)}. ${lines}.`,
      ...(after === '' ? [] : [after]),
      ...(more > 0 ? [`${String(more)} more in earnrate.`] : []),
    ].join(' '),
    rows: now.map((h) => ({
      card: at.card(h.deal.cardId),
      figure: dealBack(h.deal).replace(/ (?:cash ?)?back$/i, ''),
      detail: [
        ADDED_WORDS[addedState(h)],
        channelOnly(h.deal),
        ...dealLasts(h.deal, today),
      ]
        .filter((x) => x !== null)
        .join(' · '),
    })),
    empty: null,
  }
}

// ---------------------------------------------------------------------------
// The search box

// Stores with a saved deal whose name has a word starting with what's typed,
// up to `room` of them, besides `known` ones, which the box has already.
export function dealStores(
  saved: unknown,
  asked: string,
  today: string,
  room: number,
  known: (store: string) => boolean,
): string[] {
  const file = savedDeals(saved)
  const typed = normalizeMerchantName(asked)
  if (file === null || typed === '') return []
  const stores = new Map<string, string>()
  for (const d of file.deals) {
    const key = normalizeMerchantName(d.store)
    if (
      !d.hidden &&
      ` ${key}`.includes(` ${typed}`) &&
      !stores.has(key) &&
      dealState(d, today) !== 'gone'
    )
      stores.set(key, d.store)
  }
  const shown: string[] = []
  for (const store of [...stores.values()].sort(
    (a, b) => a.length - b.length || a.localeCompare(b),
  )) {
    if (shown.length >= room) break
    if (!known(store)) shown.push(store)
  }
  return shown
}
