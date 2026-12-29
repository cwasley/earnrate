import {
  categoryResolution,
  otherInCategory,
  resolveMerchantById,
} from '../merchants/resolve.ts'
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { catalogOn } from './account-terms.ts'
import { EPSILON } from './compare.ts'
import { creditAt } from './credits.ts'
import { evaluateCard, purchaseContext, usableAt } from './evaluate.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  idealHolding,
  membersOnlyLines,
  topOf,
  type CardFilters,
  type Exploration,
  type Picks,
} from './explore.ts'
import { irsFeePct } from './irs-fee.ts'
import {
  catalogProtections,
  heldProtections,
  protectionCategory,
  type ProtectionNote,
} from './protections.ts'
import { capBooking, applyBooking } from './record.ts'
import { recommend } from './recommend.ts'
import {
  resolveSpendLines,
  typicalSpend,
  withCurrentPicks,
} from './simulate.ts'
import {
  CREDIT_GROUP,
  CREDIT_PERIODS,
  categoryNote,
  creditCalled,
  setUpFirst,
  categoryUnranked,
  listed,
  money,
  NONE_OF_YOURS,
  possessive,
  roundCents,
  shortCardName,
} from './text.ts'
import type {
  Confidence,
  MerchantResolution,
  RankedCard,
  Recommendation,
} from './types.ts'
import { cardValuation, countsAt } from './valuation.ts'
import { walletOn } from './wallet-on.ts'

// Kinds of purchase people pay as a monthly bill, by category id. Which
// stores fall under each, and every rate, come from data.
export const BILL_CATEGORIES = [
  'phone',
  'tv_internet',
  'streaming',
  'utilities',
  'insurance',
  'software',
  'fitness',
  'housing',
] as const

export type Bill = {
  merchant: string | null // a merchant id
  category: string | null // used when merchant is null
  monthly: number | null // dollars; null for earnrate's typical amount, if any
}

export type BillChoice = { key: string; label: string; bill: Bill }

export type BillGroup = {
  // null for memberships and subscriptions that aren't a category of their own
  category: string | null
  name: string
  items: BillChoice[]
}

const byName = (a: BillChoice, b: BillChoice) =>
  a.label.localeCompare(b.label, 'en', { sensitivity: 'base' })

// The bills to pick from: each bill category's stores, then the category
// itself for a biller earnrate doesn't know, and memberships (stores whose
// purchase reads "on", like Walmart+) that fall under no bill category.
export function billChoices(catalog: Catalog): BillGroup[] {
  const merchants = [...catalog.merchants.seed, ...catalog.merchants.overrides]
  const under = (category: string, id: string) =>
    category === id || category.startsWith(`${id}.`)
  const groups: BillGroup[] = BILL_CATEGORIES.flatMap((id) => {
    const category = catalog.categories.find((c) => c.id === id)
    if (!category) return []
    const stores = merchants
      .filter((m) => under(m.category, id) && m.kind === undefined)
      .map((m): BillChoice => ({
        key: m.id,
        label: m.name,
        bill: { merchant: m.id, category: null, monthly: null },
      }))
      .sort(byName)
    return [
      {
        category: id,
        name: category.name,
        items: [
          ...stores,
          {
            key: `category:${id}`,
            label: category.name,
            bill: { merchant: null, category: id, monthly: null },
          },
        ],
      },
    ]
  })
  const memberships = merchants
    .filter(
      (m) =>
        m.preposition === 'on' &&
        !BILL_CATEGORIES.some((id) => under(m.category, id)),
    )
    .map((m): BillChoice => ({
      key: m.id,
      label: m.name,
      bill: { merchant: m.id, category: null, monthly: null },
    }))
    .sort(byName)
  return memberships.length === 0
    ? groups
    : [...groups, { category: null, name: 'Memberships', items: memberships }]
}

export type BillAssignment = {
  label: string
  merchant: MerchantResolution
  monthly: number | null // dollars, given or typical; null when neither
  typical: boolean // `monthly` is earnrate's typical amount
  cardId: string | null // null when there's no pick
  cardName: string | null // the checkout label when the wallet has one
  brandOnlyRows?: string[]
  matchedRule: string | null
  // A year on this card, per dollar billed: blended across a cap, and with
  // a held card's credit, when the amount is known.
  returnPct: number | null
  yearly: number | null // dollars a year, credit included; null without an amount
  credit: number | null // dollars of `yearly` from a credit on the card
  everyday: number | null // dollars a year on the everyday card
  gain: number | null // yearly less everyday
  confidence: Confidence | null
  reasoning: string[]
  assumptions: string[]
  warnings: string[]
  notes: string[]
  // Cell phone protection on a phone bill: named with what it costs against
  // the bill's card. It settles only an exact tie.
  protections: ProtectionNote[]
}

export type BillsAudit = {
  scope: 'wallet' | 'all cards'
  // Every-card answers: the one card that earns the most on all the bills
  // with an amount, after its annual fee.
  single: {
    cardId: string
    cardName: string
    yearly: number // dollars a year on those bills, before the fee
    annualFee: number
    net: number // yearly less the annual fee
  } | null
  everyday: {
    cardId: string
    cardName: string
    effectiveReturnPct: number
  } | null
  bills: BillAssignment[] // in the order given
  total: {
    yearly: number
    everyday: number
    gain: number
    uncounted: number // bills with a card but no amount, left out of it
  }
  assumptions: string[]
  notes: string[]
}

export type BillsOptions = {
  date: string // YYYY-MM-DD: the year counted starts this month
  // Every-card answers: the person's memberships and point values.
  memberships?: string[]
  valuations?: Wallet['valuations']
  filters?: CardFilters
}

const MONTHS = 12
const CANDIDATES = 6 // best cards for a bill tried against the others

function monthDates(start: string): string[] {
  const year = Number(start.slice(0, 4))
  const month = Number(start.slice(5, 7)) - 1
  return Array.from({ length: MONTHS }, (_, i) => {
    const y = year + Math.floor((month + i) / 12)
    const m = ((month + i) % 12) + 1
    return `${String(y)}-${String(m).padStart(2, '0')}-15`
  })
}

type Resolved = {
  index: number
  label: string
  merchant: MerchantResolution
  monthly: number | null
  typical: boolean
}

function resolveBill(catalog: Catalog, bill: Bill): MerchantResolution {
  if (bill.merchant !== null) {
    const found = resolveMerchantById(catalog, bill.merchant, null)
    if (!found) throw new Error(`unknown merchant '${bill.merchant}'`)
    return found
  }
  return otherInCategory(catalog, bill.category ?? 'other', null)
}

// Kinds whose typical amount is spread over many services, so no one bill
// has a share of it.
const MANY_SERVICES = ['streaming']

const isBillCategory = (category: string) =>
  BILL_CATEGORIES.some((id) => category === id || category.startsWith(`${id}.`))

// A subscription's own monthly price (data/bill-prices.yaml), else
// earnrate's typical monthly amount for a bill category, when it has one. A
// category's amount is all of it, so each bill of that kind gets an even
// share, whether or not the others were given amounts. A kind in
// MANY_SERVICES has no figure for one service, so its bills get none:
// `whole` holds those kinds' amounts. The
// typical month's lines for other kinds ("Everything else") are no bill's.
function typicalAmounts(
  catalog: Catalog,
  bills: { merchant: MerchantResolution; monthly: number | null }[],
): {
  amounts: Map<number, number>
  whole: Map<string, number>
  priced: Set<number>
} {
  const amounts = new Map<number, number>()
  const whole = new Map<string, number>()
  const priced = new Set<number>()
  const prices = catalog.billPrices?.prices ?? []
  bills.forEach((b, i) => {
    const price = prices.find((p) => p.merchant === b.merchant.merchantId)
    if (b.monthly !== null || price === undefined) return
    amounts.set(i, price.monthly)
    priced.add(i)
  })
  for (const spend of typicalSpend(catalog)) {
    const [line] = resolveSpendLines(catalog, [spend])
    if (line === undefined || !isBillCategory(line.merchant.category)) continue
    const same = bills
      .map((b, i) => ({ ...b, i }))
      .filter(
        (b) =>
          !priced.has(b.i) && b.merchant.category === line.merchant.category,
      )
    if (MANY_SERVICES.includes(line.merchant.category)) {
      if (same.some((b) => b.monthly === null))
        whole.set(line.merchant.category, line.monthly)
      continue
    }
    for (const b of same.filter((b) => b.monthly === null))
      amounts.set(b.i, roundCents(line.monthly / same.length))
  }
  return { amounts, whole, priced }
}

// One bill charged to one card every month of the year.
type Planned = { bill: Resolved; cardId: string; monthly: number }

type CreditPaid = { cardId: string; creditId: string; name: string }

type Replay = {
  earned: number[] // dollars a year for each planned bill, credit included
  credit: number[] // of which credit
  capped: { key: string; by: number[] }[] // a cap that ran out, and its bills
  credits: (CreditPaid | null)[]
}

type Setup = {
  wallet: Wallet // the cards as held: picks, activations, cap use so far
  cents: (card: Card) => number
  credits: boolean // a held card's credits count
}

// The year, month by month, in the plan's order: earlier bills take a cap
// first, as they're the bigger ones.
function replay(
  catalog: Catalog,
  setup: Setup,
  plan: Planned[],
  start: string,
) {
  let state = setup.wallet
  const result: Replay = {
    earned: plan.map(() => 0),
    credit: plan.map(() => 0),
    capped: [],
    credits: plan.map(() => null),
  }
  const creditUsed = new Map<string, number>()
  const capRuns = new Map<string, Set<number>>() // caps that ran out, by card
  const bookedTo = new Map<string, Set<number>>() // every bill booked to each
  const contexts = plan.map((p) =>
    purchaseContext(
      catalog,
      setup.wallet,
      p.bill.merchant,
      p.bill.merchant.category,
      {
        amount: null,
        date: start,
        country: 'US',
      },
    ),
  )
  for (const date of monthDates(start)) {
    plan.forEach((p, i) => {
      const card = catalog.cards.find((c) => c.id === p.cardId)
      const base = contexts[i]
      if (!card || !base) return
      const ctx = { ...base, date }
      const cents = countsAt(catalog, card.currency, ctx.merchantIds)
        ? setup.cents(card)
        : 0
      const irsFee = irsFeePct(catalog, p.bill.merchant, card, p.monthly)
      let left = p.monthly
      if (setup.credits) {
        const raw = state.cards.find((h) => h.id === card.id)
        const s =
          raw && creditAt(catalog, card, raw, p.bill.merchant, date, 'US')
        if (
          s &&
          s.enrolled &&
          s.anyCard === null &&
          s.key !== null &&
          p.monthly >= (s.credit.min_amount ?? 0)
        ) {
          const key = `${card.id} ${s.credit.id} ${s.key}`
          const used = creditUsed.get(key) ?? 0
          const paid = Math.max(0, Math.min(p.monthly, (s.left ?? 0) - used))
          creditUsed.set(key, used + paid)
          result.credit[i] = (result.credit[i] ?? 0) + paid
          result.earned[i] = (result.earned[i] ?? 0) + paid
          // The credit's part earns nothing where the issuer says so.
          if (s.earnsOnRest) left -= paid
          result.credits[i] = {
            cardId: card.id,
            creditId: s.credit.id,
            name: creditCalled(s),
          }
        }
      }
      for (let guard = 0; left > EPSILON && guard < 20; guard++) {
        const raw = state.cards.find((h) => h.id === card.id)
        if (!raw) break
        const held = withCurrentPicks(card, raw, date)
        const { best, nominal } = evaluateCard(card, held, ctx)
        const room =
          best.cap && best.cap.remaining > 0 ? best.cap.remaining : Infinity
        const amount = Math.min(left, room)
        const perDollar = (best.rate * cents - irsFee) / 100
        // A federal tax isn't put on a card that earns less than the IRS fee.
        if (irsFee > 0 && perDollar <= EPSILON) break
        // Past a used-up cap, another rule (or the base rate) earns instead.
        const spent = nominal.cap && nominal.cap.remaining <= EPSILON
        if (nominal.cap && (amount < left || spent)) {
          const key = `${card.id} ${nominal.cap.key}`
          capRuns.set(key, (capRuns.get(key) ?? new Set<number>()).add(i))
        }
        result.earned[i] = (result.earned[i] ?? 0) + amount * perDollar
        const booking = capBooking(
          catalog,
          {
            ...state,
            cards: state.cards.map((h) =>
              h.id === card.id ? withCurrentPicks(card, h, date) : h,
            ),
          },
          {
            cardId: card.id,
            merchant: p.bill.label,
            amount,
            date,
            channel: p.bill.merchant.channel,
          },
          p.bill.merchant,
          { ...ctx, amount },
        )
        if (booking) {
          state = applyBooking(state, booking)
          const key = `${card.id} ${booking.capKey}`
          bookedTo.set(key, (bookedTo.get(key) ?? new Set<number>()).add(i))
        }
        left -= amount
      }
    })
  }
  for (const [key, runs] of capRuns)
    if (runs.size > 0)
      result.capped.push({ key, by: [...(bookedTo.get(key) ?? [])] })
  return result
}

type Candidate = { cardId: string; picks: Picks }

// Picks for a card already in the plan, joined with a bill's own when the
// card allows that many; null when it doesn't.
function joinedPicks(card: Card, a: Picks, b: Picks): Picks | null {
  const out: Picks = { ...a }
  for (const [choice, options] of Object.entries(b)) {
    const joined = [...new Set([...(out[choice] ?? []), ...options])]
    const allowed = card.choices.find((c) => c.id === choice)?.pick ?? 0
    if (joined.length > allowed) return null
    out[choice] = joined
  }
  return out
}

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)

// The one card that earns the most on every planned bill, after its annual
// fee: each bill's top candidates, held with the picks each bill would
// want on it (from the bill's every-card ranking), one bill's picks, or as
// many of them joined as the card allows.
function singleCard(
  catalog: Catalog,
  plan: Planned[],
  order: Resolved[],
  candidatesFor: (r: Resolved) => Candidate[],
  picksAt: (r: Resolved, cardId: string) => Picks | null,
  o: {
    everyday: string | null
    start: string
    valuations: Wallet['valuations']
    memberships: string[]
  },
): BillsAudit['single'] {
  if (plan.length === 0) return null
  const ids = new Set(o.everyday === null ? [] : [o.everyday])
  for (const r of order) for (const c of candidatesFor(r)) ids.add(c.cardId)
  const picksBy = new Map(
    [...ids].map((id) => [
      id,
      plan.flatMap(({ bill }) => {
        const p = picksAt(bill, id)
        return p === null || Object.keys(p).length === 0 ? [] : [p]
      }),
    ]),
  )
  let best: NonNullable<BillsAudit['single']> | null = null
  for (const [cardId, picks] of picksBy) {
    const card = catalog.cards.find((c) => c.id === cardId)
    if (!card || !plan.every((p) => usableAt(card, p.bill.merchant, 'US')))
      continue
    // Biggest bill first: a pick that no longer fits is left out.
    const joined = picks.reduce<Picks>(
      (all, p) => joinedPicks(card, all, p) ?? all,
      {},
    )
    const tries = [{}, ...picks, joined]
    for (const tried of tries) {
      const holding = idealHolding(card, o.start, tried)
      const wallet: Wallet = {
        valuations: o.valuations,
        memberships: o.memberships,
        cards: [holding],
      }
      const cents = cardValuation(catalog, wallet, card).centsPerUnit
      const yearly = roundCents(
        sum(
          replay(
            catalog,
            { wallet, cents: () => cents, credits: false },
            plan.map((p) => ({ ...p, cardId })),
            o.start,
          ).earned,
        ),
      )
      const annualFee = card.annual_fee ?? 0
      const net = roundCents(yearly - annualFee)
      if (!best || net > best.net + EPSILON)
        best = {
          cardId,
          cardName: shortCardName(card.name),
          yearly,
          annualFee,
          net,
        }
    }
  }
  return best
}

export function billsAudit(
  given: Catalog,
  saved: Wallet | null,
  bills: Bill[],
  options: BillsOptions,
): BillsAudit {
  const start = options.date
  const catalog = catalogOn(given, start)
  const wallet = saved && walletOn(catalog, saved, start)
  const own = wallet !== null && wallet.cards.length > 0
  const memberships = own ? wallet.memberships : (options.memberships ?? [])
  const valuations = own ? wallet.valuations : (options.valuations ?? {})
  const exploreOptions = {
    filters: options.filters ?? ALL_PERSONAL_CARDS,
    memberships,
    valuations,
  }
  const purchaseOf = (m: MerchantResolution, amount: number | null) => ({
    merchant: m.input,
    amount,
    channel: null,
    date: start,
    country: 'US',
  })

  const merchants = bills.map((b) => resolveBill(catalog, b))
  const {
    amounts: typicals,
    whole,
    priced,
  } = typicalAmounts(
    catalog,
    bills.map((b, i) => ({
      merchant: merchants[i] as MerchantResolution,
      monthly: b.monthly,
    })),
  )
  const resolved: Resolved[] = bills.map((b, i) => {
    const merchant = merchants[i] as MerchantResolution
    const typical = typicals.get(i)
    return {
      index: i,
      label: merchant.resolvedName,
      merchant,
      monthly: b.monthly ?? typical ?? null,
      typical: b.monthly === null && typical !== undefined,
    }
  })

  // Every-card answers hold each card as its holder would set it up for the
  // bill; one card's picks are shared by the bills on it.
  const holdings = new Map<string, WalletCard>()
  const baseWallet: Wallet = own
    ? wallet
    : { valuations, memberships, cards: [] }
  const ownCents = new Map<string, number>()
  const centsOf = (card: Card) => {
    const known = ownCents.get(card.id)
    if (known !== undefined) return known
    const cents = cardValuation(
      catalog,
      own
        ? baseWallet
        : { valuations, memberships, cards: [idealHolding(card, start)] },
      card,
    ).centsPerUnit
    ownCents.set(card.id, cents)
    return cents
  }
  const setupWith = (): Setup => ({
    wallet: own ? baseWallet : { ...baseWallet, cards: [...holdings.values()] },
    cents: centsOf,
    credits: own,
  })

  const explored = new Map<number, Exploration>()
  // The person's own cards ranked for one bill, as a purchase answer would.
  const walletRecs = new Map<number, Recommendation>()
  const walletRec = (r: Resolved): Recommendation => {
    const known = walletRecs.get(r.index)
    if (known) return known
    const rec = recommend(
      catalog,
      baseWallet,
      purchaseOf(r.merchant, null),
      r.merchant,
    )
    walletRecs.set(r.index, rec)
    return rec
  }
  const explore = (r: Resolved): Exploration => {
    const known = explored.get(r.index)
    if (known) return known
    const found = exploreCards(
      catalog,
      {
        merchant: null,
        category: null,
        amount: r.monthly,
        channel: null,
        date: start,
      },
      exploreOptions,
      r.merchant,
    )
    explored.set(r.index, found)
    return found
  }
  const candidates = new Map<number, Candidate[]>()
  const unassigned = new Map<number, Recommendation>()
  const candidatesFor = (r: Resolved): Candidate[] => {
    const known = candidates.get(r.index)
    if (known) return known
    const rec = own
      ? recommend(
          catalog,
          baseWallet,
          purchaseOf(r.merchant, r.monthly),
          r.merchant,
          { credits: false },
        )
      : null
    if (rec && !rec.decision) {
      unassigned.set(r.index, rec)
      return []
    }
    const found = rec
      ? rec.ranked.map((c) => ({ cardId: c.cardId, picks: {} }))
      : explore(r).ranked.map((e) => ({ cardId: e.cardId, picks: e.picks }))
    candidates.set(r.index, found.slice(0, CANDIDATES))
    return found.slice(0, CANDIDATES)
  }

  const holdingFor = (c: Candidate): WalletCard | null => {
    if (own) return null
    const card = catalog.cards.find((x) => x.id === c.cardId)
    if (!card) return null
    const held = holdings.get(c.cardId)
    if (!held) return idealHolding(card, start, c.picks)
    const picks = joinedPicks(card, held.chosen?.picks ?? {}, c.picks)
    return picks === null ? held : idealHolding(card, start, picks)
  }

  // Biggest bills first, so they take a shared cap; those without an amount
  // are placed after, by what a dollar more earns on each card.
  const order = [...resolved]
    .filter((r) => !categoryUnranked(catalog, r.merchant.category))
    .sort((a, b) => (b.monthly ?? -1) - (a.monthly ?? -1))
  const plan: Planned[] = []
  const chosen = new Map<number, Candidate>()
  for (const r of order) {
    let best: {
      candidate: Candidate
      total: number
      holding: WalletCard | null
    } | null = null
    for (const c of candidatesFor(r)) {
      const holding = holdingFor(c)
      const card = catalog.cards.find((x) => x.id === c.cardId)
      if (!card || !usableAt(card, r.merchant, 'US')) continue
      const trial = [
        ...plan,
        { bill: r, cardId: c.cardId, monthly: r.monthly ?? 1 },
      ]
      const setup = setupWith()
      if (holding)
        setup.wallet = {
          ...setup.wallet,
          cards: [
            ...setup.wallet.cards.filter((h) => h.id !== holding.id),
            holding,
          ],
        }
      const total = sum(replay(catalog, setup, trial, start).earned)
      if (!best || total > best.total + EPSILON)
        best = { candidate: c, total, holding }
    }
    if (!best) continue
    chosen.set(r.index, best.candidate)
    if (best.holding) holdings.set(best.holding.id, best.holding)
    if (r.monthly !== null)
      plan.push({ bill: r, cardId: best.candidate.cardId, monthly: r.monthly })
  }

  const final = replay(catalog, setupWith(), plan, start)

  // The everyday card: the best of the person's own cards, or of every
  // card, for everything else.
  const otherResolution = categoryResolution(catalog, 'other', null)
  let everyday: BillsAudit['everyday'] = null
  let everydaySetup: Setup | null = null
  if (own) {
    const rec = recommend(
      catalog,
      baseWallet,
      purchaseOf(otherResolution, null),
      otherResolution,
      {
        credits: false,
      },
    )
    const top = rec.decision && rec.ranked[0]
    if (top) {
      everyday = {
        cardId: top.cardId,
        cardName: top.checkoutLabel ?? shortCardName(top.cardName),
        effectiveReturnPct: top.effectiveReturnPct,
      }
      everydaySetup = { wallet: baseWallet, cents: centsOf, credits: true }
    }
  } else {
    const top = exploreCards(
      catalog,
      {
        merchant: null,
        category: 'other',
        amount: null,
        channel: null,
        date: start,
      },
      exploreOptions,
    ).ranked[0]
    const card = catalog.cards.find((c) => c.id === top?.cardId)
    if (top && card) {
      everyday = {
        cardId: top.cardId,
        cardName: shortCardName(top.cardName),
        effectiveReturnPct: top.effectiveReturnPct,
      }
      everydaySetup = {
        wallet: {
          valuations,
          memberships,
          cards: [idealHolding(card, start, top.picks)],
        },
        cents: (c) =>
          cardValuation(
            catalog,
            { valuations, memberships, cards: [idealHolding(c, start)] },
            c,
          ).centsPerUnit,
        credits: false,
      }
    }
  }

  const single = own
    ? null
    : singleCard(
        catalog,
        plan,
        order,
        candidatesFor,
        (r, id) =>
          explore(r).ranked.find((e) => e.cardId === id)?.picks ?? null,
        {
          everyday: everyday?.cardId ?? null,
          start,
          valuations,
          memberships,
        },
      )

  const labels = (is: number[]) => is.map((i) => plan[i]?.bill.label ?? '')

  const assignments = resolved.map((r): BillAssignment => {
    const blank: BillAssignment = {
      label: r.label,
      merchant: r.merchant,
      monthly: r.monthly,
      typical: r.typical,
      cardId: null,
      cardName: null,
      matchedRule: null,
      returnPct: null,
      yearly: null,
      credit: null,
      everyday: null,
      gain: null,
      confidence: r.merchant.confidence,
      reasoning: [],
      assumptions: [],
      warnings: [],
      notes: [],
      protections: [],
    }
    if (categoryUnranked(catalog, r.merchant.category)) {
      const note = categoryNote(catalog, r.merchant.category)
      const rec = recommend(
        catalog,
        baseWallet,
        purchaseOf(r.merchant, r.monthly),
        r.merchant,
      )
      return {
        ...blank,
        assumptions: rec.assumptions,
        notes: note === null ? [] : [note],
      }
    }
    const pick = chosen.get(r.index)
    const card = catalog.cards.find((c) => c.id === pick?.cardId)
    if (!pick || !card) {
      const rec = unassigned.get(r.index)
      if (rec?.noneSpendable)
        return {
          ...blank,
          confidence: null,
          assumptions: rec.assumptions,
          warnings: rec.warnings,
          notes: [rec.noneSpendable],
          brandOnlyRows: rec.ranked.flatMap((c) =>
            c.brandOnly
              ? [
                  `${c.checkoutLabel ?? shortCardName(c.cardName)} · ${c.brandOnly.short}`,
                ]
              : [],
          ),
        }
      return {
        ...blank,
        assumptions: rec?.assumptions ?? [],
        notes: [
          own ? NONE_OF_YOURS : "earnrate doesn't know a card that works here.",
        ],
      }
    }
    // The chosen card's own answer: its rule, reasoning and warnings, with
    // its points valued as they would be beside the person's other cards.
    const held = own
      ? baseWallet.cards.find((h) => h.id === card.id)
      : holdings.get(card.id)
    const single: Wallet = {
      valuations,
      memberships,
      cards: held ? [held] : [],
    }
    const rec = recommend(
      catalog,
      single,
      purchaseOf(r.merchant, r.monthly),
      r.merchant,
      {
        // Credits are worked out over the year, shared between bills, below.
        credits: false,
        ...(own
          ? { poolWith: baseWallet.cards.filter((h) => h.id !== card.id) }
          : {}),
      },
    )
    const ranked: RankedCard | undefined = rec.ranked[0]
    const at = plan.findIndex((p) => p.bill.index === r.index)
    const notes: string[] = []
    const note = rec.categoryNote
    if (note !== null) notes.push(note)

    const name = shortCardName(card.name)
    let yearly: number | null = null
    let credit: number | null = null
    let returnPct: number | null =
      ranked === undefined
        ? null
        : Math.max(
            0,
            ranked.effectiveReturnPct -
              irsFeePct(catalog, r.merchant, card, r.monthly),
          )
    let everydayYearly: number | null = null
    if (at >= 0 && r.monthly !== null) {
      yearly = roundCents(final.earned[at] ?? 0)
      credit = roundCents(final.credit[at] ?? 0)
      returnPct = ((yearly - credit) / (r.monthly * MONTHS)) * 100
      const paid = final.credits[at]
      const sharing = paid
        ? plan.flatMap((_, j) => {
            const c = final.credits[j]
            return j !== at &&
              c?.cardId === paid.cardId &&
              c.creditId === paid.creditId &&
              (final.credit[j] ?? 0) > 0
              ? [j]
              : []
          })
        : []
      if (paid && credit > 0)
        notes.push(
          `Includes ${money(credit)} a year from ${possessive(name)} ${paid.name}${sharing.length === 0 ? '' : `, shared with ${listed(labels(sharing))}`}.`,
        )
      else if (paid && sharing.length > 0)
        notes.push(
          `${possessive(name)} ${paid.name} is used up by ${listed(labels(sharing))}.`,
        )
      for (const cap of final.capped) {
        if (!cap.by.includes(at)) continue
        const others = labels(cap.by.filter((j) => j !== at))
        notes.push(
          others.length === 0
            ? `This bill uses up ${possessive(name)} cap at its top rate, so the rest earns less.`
            : `Shares ${possessive(name)} cap with ${listed(others)}. Once it's used up, the rest earns less.`,
        )
      }
      if (everyday && everydaySetup)
        everydayYearly = roundCents(
          sum(
            replay(
              catalog,
              everydaySetup,
              [{ bill: r, cardId: everyday.cardId, monthly: r.monthly }],
              start,
            ).earned,
          ),
        )
    }
    // Off its own best card: the bills that took that card's picks or cap.
    const first = candidatesFor(r)[0]
    const other = catalog.cards.find((c) => c.id === first?.cardId)
    if (first && other && other.id !== card.id) {
      const on = plan
        .filter((p) => p.cardId === other.id)
        .map((p) => p.bill.label)
      const theirs = holdings.get(other.id)
      const picksTaken =
        theirs !== undefined &&
        joinedPicks(other, theirs.chosen?.picks ?? {}, first.picks) === null
      if (on.length > 0)
        notes.push(
          picksTaken
            ? `${possessive(shortCardName(other.name))} picks go to ${listed(on)}, so this goes on ${name}.`
            : `${possessive(shortCardName(other.name))} top rate here is used up by ${listed(on)}, so this goes on ${name}.`,
        )
    }
    if (own) {
      const waiting =
        held && creditAt(catalog, card, held, r.merchant, start, 'US')
      if (waiting && !waiting.enrolled && waiting.anyCard === null)
        notes.push(
          `${possessive(name)} ${creditCalled(waiting)} pays up to ${money(waiting.periodAmount)} ${CREDIT_PERIODS[waiting.period]} of this once you ${setUpFirst(waiting.setup).replace(/ first$/, '')}. It isn't counted until it's marked in My wallet.`,
        )
      for (const line of walletRec(r).ifEnrolled)
        if (line.cardId !== card.id) notes.push(line.text)
    } else {
      const found = explore(r)
      for (const c of found.credits)
        notes.push(`${CREDIT_GROUP}: ${shortCardName(c.cardName)}, ${c.text}.`)
      notes.push(
        ...membersOnlyLines(catalog, topOf(found, 1, true).membersOnly),
      )
    }
    return {
      ...blank,
      cardId: card.id,
      cardName: held?.checkout_label ?? shortCardName(card.name),
      matchedRule: ranked?.matchedRule ?? null,
      returnPct,
      yearly,
      credit,
      everyday: everydayYearly,
      gain:
        yearly === null || everydayYearly === null
          ? null
          : roundCents(yearly - everydayYearly),
      confidence: rec.decision?.confidence ?? r.merchant.confidence,
      reasoning: ranked?.reasoning ?? [],
      assumptions: rec.assumptions,
      warnings: [...rec.warnings, ...(ranked?.warnings ?? [])],
      notes,
      protections: own
        ? heldProtections(
            catalog,
            protectionCategory(catalog, r.merchant),
            [
              {
                cardId: card.id,
                name: held?.checkout_label ?? name,
                ...(returnPct === null ? {} : { pct: returnPct }),
              },
              ...baseWallet.cards
                .filter((h) => h.id !== card.id)
                .map((h) => {
                  const rate = walletRec(r).ranked.find(
                    (x) => x.cardId === h.id,
                  )?.effectiveReturnPct
                  return {
                    cardId: h.id,
                    name:
                      h.checkout_label ??
                      shortCardName(
                        catalog.cards.find((c) => c.id === h.id)?.name ?? h.id,
                      ),
                    ...(rate === undefined ? {} : { pct: rate }),
                  }
                }),
            ],
            {
              pick: card.id,
              amount: r.monthly === null ? null : roundCents(r.monthly * 12),
              yearly: true,
            },
          )
        : catalogProtections(
            catalog,
            protectionCategory(catalog, r.merchant),
            explore(r).ranked.map((e) => ({
              cardId: e.cardId,
              name: shortCardName(e.cardName),
            })),
          ),
    }
  })

  const counted = assignments.filter((a) => a.yearly !== null)
  const yearly = roundCents(sum(counted.map((a) => a.yearly ?? 0)))
  const everydayTotal = roundCents(
    sum(counted.map((a) => a.everyday ?? a.yearly ?? 0)),
  )
  const assumed = resolved.filter((r) => r.typical && !priced.has(r.index))
  const atPrice = resolved.filter((r) => priced.has(r.index))
  const split = assumed.some(
    (r) =>
      assumed.filter((o) => o.merchant.category === r.merchant.category)
        .length > 1,
  )
  const assumptions = [
    "A year from this month at today's rates, the same amount each month.",
    ...(assumed.length === 0
      ? []
      : [
          `Amounts you didn't give are earnrate's typical U.S. ones: ${assumed.map((r) => `${r.label} ${money(r.monthly ?? 0)}`).join(', ')} a month.${split ? ' Bills of one kind split its typical amount.' : ''}`,
        ]),
    ...atPrice.map(
      (r) => `${r.label} at its monthly price, ${money(r.monthly ?? 0)}.`,
    ),
    ...[...whole].map(([category, monthly]) => {
      const name =
        catalog.categories.find((c) => c.id === category)?.name ?? category
      return `${name} need an amount each: earnrate's typical ${money(monthly)} a month is for all of them together.`
    }),
  ]
  return {
    scope: own ? 'wallet' : 'all cards',
    single,
    everyday,
    bills: assignments,
    total: {
      yearly,
      everyday: everydayTotal,
      gain: roundCents(yearly - everydayTotal),
      uncounted: assignments.filter(
        (a) => a.cardId !== null && a.yearly === null,
      ).length,
    },
    assumptions,
    notes: [],
  }
}

// Under the total of a card for each bill, which counts what the bills earn
// and not what a card it names costs to hold. Only every-card answers say
// it, and never for a card in `held`: those fees are already being paid.
export function billsFeesText(
  catalog: Catalog,
  audit: BillsAudit,
  held: readonly string[] = [],
): string | null {
  if (audit.scope === 'wallet') return null
  const ids = new Set(
    audit.bills.flatMap((b) =>
      b.yearly !== null && b.cardId !== null && !held.includes(b.cardId)
        ? [b.cardId]
        : [],
    ),
  )
  const cards = [...ids].flatMap((id) => {
    const card = catalog.cards.find((c) => c.id === id)
    return card && (card.annual_fee ?? 0) > 0 ? [card] : []
  })
  const [first] = cards
  if (!first) return null
  const fees = money(sum(cards.map((c) => c.annual_fee ?? 0)))
  return cards.length === 1
    ? `Before the ${possessive(shortCardName(first.name))} ${fees} annual fee.`
    : `Before ${fees} in annual fees (${listed(cards.map((c) => shortCardName(c.name)))}).`
}
