// The earnrate score: 0 to 100 for how much a wallet, as it's really set up,
// nets in a year against a yardstick: the larger of the best one or two
// cards from every card for this spending (no credits counted) and this
// wallet fully set up plus the best card to add, which counts only when it
// adds CARD_TO_ADD_LINE a year or more. Credits count once marked used;
// unanswered ones count as not used. Node-free: earnrate.dev and the iPhone
// app run it on the device.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { openingFacts, yearAhead } from './account-terms.ts'
import { EPSILON } from './compare.ts'
import { creditChoices } from './credits.ts'
import { heldMarks, heldNights } from './credit-marks.ts'
import { activationGroup, isActivated } from './evaluate.ts'
import type { Picks } from './explore.ts'
import { currentPeriodEnd, periodKey } from './periods.ts'
import type { Spending } from './renewal.ts'
import {
  projectedWallet,
  simulateAdditions,
  simulateWallet,
  type Addition,
} from './simulate.ts'
import {
  capitalize,
  possessive,
  quarterName,
  shortCardName,
  wholeDollars,
} from './text.ts'
import { currencyValuation } from './valuation.ts'
import { walletOn } from './wallet-on.ts'
import {
  fromSkipped,
  reportBest,
  reportOptions,
  reportWallet,
  type ReportCard,
  type ReportInput,
} from './wallet-report.ts'

export type ScoreRank = '1x' | '2x' | '3x' | '4x' | '5x' | '10x'

// Each rank from its lowest score up (Collin, 2026-12-09).
export const SCORE_RANKS: readonly { rank: ScoreRank; from: number }[] = [
  { rank: '1x', from: 0 },
  { rank: '2x', from: 50 },
  { rank: '3x', from: 70 },
  { rank: '4x', from: 80 },
  { rank: '5x', from: 90 },
  { rank: '10x', from: 97 },
]

// A card to add counts toward the yardstick, and is named, only when it adds
// this many whole dollars a year or more (Collin, 2026-12-08).
export const CARD_TO_ADD_LINE = 25

// The most rows `raise` holds. Every raise-it list shows exactly `raise`'s
// rows (the iPhone puts the credits row first), and the sentence counts the
// to-dos among them.
export const RAISE_ROWS = 5

// The report's input, plus the bonuses the person has activated. `picks`
// are the picks made for the current period: a card with a choice left out
// earns as if nothing were picked (an automatic choice keeps the best pick,
// since the issuer applies it).
export type ScoreInput = {
  cards: (ReportInput['cards'][number] & { activated?: string[] })[]
  memberships: string[]
  valuations: Record<string, number> // cents a point, by currency
  // Changes only the card named to add, never the score.
  skippedIssuers?: string[]
}

// The best one or two cards from every personal card earnrate knows for
// this spending, counting no credits. The slow part: it depends only on the
// spending, memberships, point values, card data and date, so a caller can
// keep it and pass it back in.
export type ScratchBest = { cardIds: string[]; net: number }

export type ScoreTodo = {
  kind: 'todo'
  action: 'activate' | 'pick'
  id: string // "activate:<card>:<rules>", "pick:<card>"
  cardId: string
  title: string // "Activate Chase Freedom Flex this quarter"
  // This quarter's to-dos only: the last day to do it, the quarter's end or
  // an earlier activation deadline.
  due: string | null
  points: number
  dollars: number // a year
  // What doing it changes in the wallet: rule ids to add to the card's
  // activations, or the picks the score counted for it.
  done: { activated: string[] } | { picks: Picks }
}

export type RaiseRow =
  | ScoreTodo
  | { kind: 'credits'; title: string; unanswered: number; cardIds: string[] }
  | {
      kind: 'card'
      title: string
      cardId: string
      // What the score would really rise by with this card added and set up
      // (`done`), its credits not yet answered: 0 when that rounds to nothing.
      points: number
      dollars: number
      done: { picks: Picks; activated: string[] }
    }

export type WalletScore = {
  score: number
  rank: ScoreRank
  next: { rank: ScoreRank; points: number } | null // null at 10x
  cards: number // the cards scored
  net: number // a year, as set up
  netSetUp: number // a year, with every to-do done
  yardstick: number
  yardstickKind: 'scratch' | 'add'
  scratch: ScratchBest
  // `scratch` is a one-card wallet's own card with the card to add beside
  // it, not two cards from every card.
  scratchWithYours: boolean
  // Credits held but not yet answered: the score counts them as not used.
  creditsUnanswered: number
  rows: {
    setUp: { points: number; todos: number }
    credits: {
      used: number
      skipped: number
      unanswered: number
      dollars: number // the credits marked used, a year
    }
    // The card to add, when it adds CARD_TO_ADD_LINE or more. Its points
    // are 0 when adding it would lower the score.
    cards: { points: number; cardId: string | null }
  }
  todos: ScoreTodo[] // every to-do worth a dollar or more, by points
  // The card to add, with the points it would really add; empty when no
  // card adds CARD_TO_ADD_LINE a year, or adding it would lower the score.
  cardPoints: CardPoints[]
  // At most RAISE_ROWS: to-dos worth a point, by points, then unanswered
  // credits, then the card to add last, a point or not, unless adding it
  // would lower the score. Never a card to close.
  raise: RaiseRow[]
}

export type CardPoints = { cardId: string; points: number; dollars: number }

export type ScoreOptions = {
  scratch?: ScratchBest | null
  // The name a to-do uses for a card; the card's short name by default.
  cardName?: (cardId: string) => string
  // False runs both card-to-add searches in full and keeps nothing.
  memo?: boolean
}

type CardRow = Extract<RaiseRow, { kind: 'card' }>
type CreditsRow = Extract<RaiseRow, { kind: 'credits' }>
type CardToAdd = Omit<CardRow, 'kind' | 'title'>

// `walletScoreFirst`'s score: all of `walletScore` but the card to add's
// points, which take a second search (about half a score's time). The card
// keeps its row in `raise`, with no points yet, as it does whenever they come
// to 0 or more. `cardToAddPoints` works them out and `withCardPoints` puts
// them in, which gives exactly what `walletScore` gives.
export type FirstScore = Omit<WalletScore, 'rows' | 'cardPoints' | 'raise'> & {
  rows: Omit<WalletScore['rows'], 'cards'> & {
    cards: { points: null; cardId: string | null }
  }
  cardPoints: null
  raise: (
    Exclude<RaiseRow, CardRow> | (Omit<CardRow, 'points'> & { points: null })
  )[]
  // What the second search starts from; null with no card to add.
  pending: {
    cardId: string
    picks: Picks
    gain: number
    scratch: ScratchBest | null
  } | null
}

const clampScore = (n: number) => Math.max(0, Math.min(100, Math.round(n)))

const scoreOf = (net: number, yardstick: number) =>
  clampScore((100 * net) / yardstick)

export function rankOf(score: number): ScoreRank {
  let rank: ScoreRank = '1x'
  for (const r of SCORE_RANKS) if (score >= r.from) rank = r.rank
  return rank
}

function nextRank(score: number): WalletScore['next'] {
  const up = SCORE_RANKS.find((r) => r.from > score)
  return up ? { rank: up.rank, points: up.from - score } : null
}

const known = (catalog: Catalog, input: ScoreInput) =>
  input.cards.filter((c) => catalog.cards.some((x) => x.id === c.id))

export function scratchBest(
  catalog: Catalog,
  input: Pick<ScoreInput, 'memberships' | 'valuations'>,
  today: string,
  spending: Spending,
): ScratchBest | null {
  const { pair, single } = reportBest(
    catalog,
    { cards: [], memberships: input.memberships, valuations: input.valuations },
    today,
    spending,
  )
  const top =
    pair !== null && (single === null || pair.net > single.net + EPSILON)
      ? pair
      : single
  return top === null
    ? null
    : { cardIds: top.cards.map((c) => c.cardId), net: top.net }
}

// A saved wallet as the score reads it: its cards with this period's picks,
// credit answers, free night values and activations, its memberships and
// point values.
export function walletScoreInput(
  catalog: Catalog,
  saved: Wallet,
  today: string,
): ScoreInput {
  const wallet = walletOn(catalog, saved, today)
  return {
    cards: wallet.cards.flatMap((h) => {
      const card = catalog.cards.find((c) => c.id === h.id)
      if (!card) return []
      const chosen = h.chosen
      const picks: Picks = {}
      for (const choice of card.choices) {
        const stale =
          choice.period !== 'until_changed' &&
          chosen?.period !== periodKey(choice.period, today, null)
        const ids = stale
          ? []
          : (chosen?.picks[choice.id] ?? [])
              .filter((o) => o in choice.options)
              .slice(0, choice.pick)
        if (ids.length > 0) picks[choice.id] = ids
      }
      const m = heldMarks(card, h)
      const nights = heldNights(card, h)
      const opening = openingFacts(catalog, h, today)
      return [
        {
          id: h.id,
          picks,
          ...(m.used.length > 0 ? { used: m.used } : {}),
          ...(m.skipped.length > 0 ? { skipped: m.skipped } : {}),
          ...(Object.keys(nights).length > 0 ? { nights } : {}),
          ...(opening ? { opening } : {}),
          ...(h.activated.length > 0 ? { activated: h.activated } : {}),
        },
      ]
    }),
    memberships: wallet.memberships.filter((m) =>
      catalog.memberships.some((x) => x.id === m),
    ),
    valuations: Object.fromEntries(
      Object.keys(wallet.valuations)
        .filter((id) => catalog.currencies.some((c) => c.id === id))
        .map((id) => [id, currencyValuation(catalog, wallet, id).centsPerUnit]),
    ),
    ...(wallet.skipped_issuers?.length
      ? { skippedIssuers: wallet.skipped_issuers }
      : {}),
  }
}

type Done = { activated?: { cardId: string; ids: string[] }; picked?: string }

const currentRule = (
  rule:
    | { valid_from?: string | undefined; valid_to?: string | undefined }
    | undefined,
  today: string,
) =>
  rule !== undefined &&
  (rule.valid_from ?? '0000') <= today &&
  (rule.valid_to ?? '9999') >= today

// The engine's projection, fully set up, with this period's activations not
// made and the picks it assumed taken off again. Rotating quarters still to
// come count as done: they're not a to-do yet.
function asSetUp(
  catalog: Catalog,
  projected: Wallet,
  report: ReportCard[],
  input: ScoreInput,
  today: string,
  done: Done = {},
): Wallet {
  return {
    ...projected,
    cards: projected.cards.map((held): WalletCard => {
      const card = catalog.cards.find((c) => c.id === held.id)
      if (!card) return held
      const given = input.cards.find((c) => c.id === held.id)
      const recorded = {
        ...held,
        activated: [
          ...(given?.activated ?? []),
          ...(done.activated?.cardId === held.id ? done.activated.ids : []),
        ],
      }
      const activated = held.activated.filter(
        (ruleId) =>
          !currentRule(
            card.rules.find((r) => r.id === ruleId),
            today,
          ) || isActivated(card, recorded, ruleId),
      )
      const assumed =
        report.find((c) => c.cardId === held.id)?.assumed === true &&
        done.picked !== held.id
      let chosen = held.chosen
      if (chosen && assumed) {
        const picks: Picks = {}
        for (const [choice, ids] of Object.entries(chosen.picks)) {
          const automatic = card.choices.find((c) => c.id === choice)?.automatic
          if ((given?.picks[choice] ?? []).length > 0 || automatic)
            picks[choice] = ids
        }
        chosen =
          Object.keys(picks).length > 0 ? { ...chosen, picks } : undefined
      }
      const { chosen: _was, ...rest } = held
      return { ...rest, activated, ...(chosen ? { chosen } : {}) }
    }),
  }
}

type TodoDraft = Omit<ScoreTodo, 'points' | 'dollars'> & { change: Done }

function todoDrafts(
  catalog: Catalog,
  projected: Wallet,
  report: ReportCard[],
  input: ScoreInput,
  today: string,
  name: (cardId: string) => string,
): TodoDraft[] {
  const out: TodoDraft[] = []
  const setUp = asSetUp(catalog, projected, report, input, today)
  for (const held of projected.cards) {
    const card = catalog.cards.find((c) => c.id === held.id)
    const now = setUp.cards.find((c) => c.id === held.id)
    if (!card || !now) continue
    const seen = new Set<string>()
    for (const ruleId of held.activated) {
      if (now.activated.includes(ruleId) || seen.has(ruleId)) continue
      const ids = activationGroup(card, ruleId)
      for (const id of ids) seen.add(id)
      const rules = card.rules.filter((r) => ids.includes(r.id))
      const open = rules.every(
        (r) =>
          (r.activate_by === undefined || r.activate_by >= today) &&
          (r.activate_from === undefined || r.activate_from <= today),
      )
      if (!open) continue
      const first = rules[0]
      const quarter =
        first?.valid_from !== undefined && first.valid_to !== undefined
          ? quarterName(first.valid_from, first.valid_to)
          : null
      const ends = rules
        .flatMap((r) => [r.activate_by, r.valid_to])
        .filter((d): d is string => d !== undefined)
        .sort()
      out.push({
        kind: 'todo',
        action: 'activate',
        id: `activate:${card.id}:${ids.join(',')}`,
        cardId: card.id,
        title:
          quarter === null
            ? `Activate ${possessive(name(card.id))} bonus`
            : `Activate ${name(card.id)} this quarter`,
        due: quarter === null ? null : (ends[0] ?? null),
        done: { activated: ids },
        change: { activated: { cardId: card.id, ids } },
      })
    }
    const r = report.find((c) => c.cardId === held.id)
    const taken = card.choices.filter(
      (c) =>
        !c.automatic &&
        (input.cards.find((x) => x.id === held.id)?.picks[c.id] ?? [])
          .length === 0 &&
        (r?.picks[c.id] ?? []).length > 0,
    )
    if (r?.assumed && taken.length > 0) {
      const many = taken.reduce((n, c) => n + c.pick, 0) > 1
      out.push({
        kind: 'todo',
        action: 'pick',
        id: `pick:${card.id}`,
        cardId: card.id,
        title: `Pick your ${name(card.id)} ${many ? 'categories' : 'category'}`,
        due: taken.some((c) => c.period === 'quarter')
          ? currentPeriodEnd('quarter', today, null)
          : null,
        done: {
          picks: Object.fromEntries(
            taken.map((c) => [c.id, r.picks[c.id] ?? []]),
          ),
        },
        change: { picked: card.id },
      })
    }
  }
  return out
}

export const cardName = (catalog: Catalog, cardId: string) => {
  const card = catalog.cards.find((c) => c.id === cardId)
  return card ? (card.short_name ?? shortCardName(card.name)) : 'this card'
}

// This period's bonuses on a card that can still be activated.
const activationsOpen = (catalog: Catalog, cardId: string, today: string) =>
  (catalog.cards.find((c) => c.id === cardId)?.rules ?? [])
    .filter(
      (r) =>
        r.requires?.activation === true &&
        currentRule(r, today) &&
        (r.activate_by === undefined || r.activate_by >= today) &&
        (r.activate_from === undefined || r.activate_from <= today),
    )
    .map((r) => r.id)

// Credit answers never change which card the search puts first (no rate reads
// them; held credits move every candidate alike), so the first card is kept
// under everything else the search reads. Keyed by catalog identity: a
// catalog must never be changed in place.
const SEARCHES_KEPT = 32
const searches = new WeakMap<Catalog, Map<string, Found<string>>>()

// The best card to add, and the best from a bank the person hasn't skipped.
type Found<T> = { best: T | null; next: T | null }

const CREDIT_MARKS = new Set(['enrolled', 'skipped_credits', 'night_values'])

function searchKey(
  wallet: Wallet,
  lines: Spending['lines'],
  options: ReturnType<typeof reportOptions>,
  skippedIssuers: string[],
): string {
  const unmarked = {
    ...wallet,
    cards: wallet.cards.map((held) =>
      Object.fromEntries(
        Object.entries(held).filter(([k]) => !CREDIT_MARKS.has(k)),
      ),
    ),
  }
  return JSON.stringify([options, unmarked, lines, skippedIssuers])
}

function bestToAdd(
  catalog: Catalog,
  wallet: Wallet,
  lines: Spending['lines'],
  options: ReturnType<typeof reportOptions>,
  skippedIssuers: string[],
  memo: boolean,
): Found<Addition> {
  const skipped = fromSkipped(catalog, { skippedIssuers })
  const search = (consider?: (c: Card) => boolean): Found<Addition> => {
    const { additions } = simulateAdditions(
      catalog,
      wallet,
      lines,
      options,
      consider,
    )
    return {
      best: additions[0] ?? null,
      next: additions.find((a) => !skipped(a.cardId)) ?? null,
    }
  }
  if (!memo) return search()
  let kept = searches.get(catalog)
  if (!kept) {
    kept = new Map()
    searches.set(catalog, kept)
  }
  const key = searchKey(wallet, lines, options, skippedIssuers)
  const first = kept.get(key)
  if (first !== undefined) {
    kept.delete(key)
    kept.set(key, first)
    return first.best === null
      ? { best: null, next: null }
      : search((c) => c.id === first.best || c.id === first.next)
  }
  const found = search()
  kept.set(key, {
    best: found.best?.cardId ?? null,
    next: found.next?.cardId ?? null,
  })
  if (kept.size > SEARCHES_KEPT) {
    const oldest = kept.keys().next().value
    if (oldest !== undefined) kept.delete(oldest)
  }
  return found
}

// The card-to-add search for this input is kept already.
function searchKept(
  catalog: Catalog,
  input: ScoreInput,
  today: string,
  spending: Spending,
): boolean {
  const scored: ScoreInput = { ...input, cards: known(catalog, input) }
  const { wallet } = reportWallet(catalog, scored, today, spending)
  const key = searchKey(
    wallet,
    spending.lines,
    reportOptions(catalog, scored, today),
    scored.skippedIssuers ?? [],
  )
  return searches.get(catalog)?.has(key) === true
}

// The number and what it rests on. Null with no card earnrate knows, or no
// spending to score.
function scoreCore(
  catalog: Catalog,
  input: ScoreInput,
  today: string,
  spending: Spending,
  given: ScratchBest | null | undefined,
  memo: boolean,
) {
  const cards = known(catalog, input)
  if (cards.length === 0) return null
  const scored: ScoreInput = { ...input, cards }
  const { wallet, cards: report } = reportWallet(
    catalog,
    scored,
    today,
    spending,
  )
  const ids = wallet.cards.map((c) => c.id)
  const projected = projectedWallet(wallet, catalog, today)
  const simulate = (w: Wallet) =>
    simulateWallet(catalog, w, spending.lines, today, ids)
  const full = simulate(projected)
  const net = simulate(asSetUp(catalog, projected, report, scored, today)).net
  // The best card to add, from one run (reportAdditions').
  const add = bestToAdd(
    catalog,
    wallet,
    spending.lines,
    reportOptions(catalog, scored, today),
    scored.skippedIssuers ?? [],
    memo,
  )
  const best =
    add.best !== null && Math.round(add.best.gain) > 0 ? add.best : null

  const fromScratch =
    given === undefined ? scratchBest(catalog, scored, today, spending) : given
  let scratch = fromScratch
  let withYours = false
  // Beside one held card, the card to add makes a pair the catalog's
  // shortlist can miss, as in reportBest.
  if (best !== null && cards.length === 1) {
    const pairNet = best.simulation.net - best.simulation.heldCredits
    if (scratch === null || pairNet > scratch.net + EPSILON) {
      scratch = {
        cardIds: best.simulation.cards.map((c) => c.cardId),
        net: pairNet,
      }
      withYours = true
    }
  }
  const counts = (a: Addition | null) =>
    a !== null && Math.round(a.gain) >= CARD_TO_ADD_LINE ? a : null
  const withCard = full.net + (counts(best)?.gain ?? 0)
  const scratchNet = scratch?.net ?? -Infinity
  const yardstick = Math.max(scratchNet, withCard)
  if (!(yardstick > 0) || scratch === null) return null
  return {
    cards,
    scored,
    wallet,
    report,
    projected,
    simulate,
    full,
    net,
    next: counts(add.next),
    fromScratch,
    scratch,
    withYours,
    withCard,
    scratchNet,
    yardstick,
    score: scoreOf(net, yardstick),
  }
}

type Core = NonNullable<ReturnType<typeof scoreCore>>

type Next = { cardId: string; picks: Picks; gain: number }

const doneOf = (catalog: Catalog, next: Next, today: string) => ({
  picks: next.picks,
  activated: activationsOpen(catalog, next.cardId, today),
})

// The input with the card to add added and set up, its credits unanswered.
function withAdded(
  catalog: Catalog,
  scored: ScoreInput,
  next: Next,
  today: string,
): ScoreInput {
  const done = doneOf(catalog, next, today)
  return {
    ...scored,
    cards: [
      ...scored.cards,
      {
        id: next.cardId,
        picks: done.picks,
        ...(done.activated.length > 0 ? { activated: done.activated } : {}),
      },
    ],
  }
}

// The card to add with the points it would really add. Adding a card moves
// the yardstick, so they're the score of the wallet with it added and set up
// (its credits unanswered, as they are the moment it's added), against that
// wallet's own yardstick, less the score now. Below zero when the next card
// to add then adds more still.
function cardToAdd(
  catalog: Catalog,
  scored: ScoreInput,
  next: Next,
  score: number,
  fromScratch: ScratchBest | null,
  today: string,
  spending: Spending,
  memo: boolean,
): CardToAdd {
  // Every card is tried as the next one to add: a spend milestone or point
  // pooling can make a card add more beside the new card than it adds now.
  const after = scoreCore(
    catalog,
    withAdded(catalog, scored, next, today),
    today,
    spending,
    fromScratch,
    memo,
  )
  return {
    cardId: next.cardId,
    dollars: next.gain,
    points: (after?.score ?? score) - score,
    done: doneOf(catalog, next, today),
  }
}

// At most RAISE_ROWS: to-dos worth a point, by points, then unanswered
// credits, then the card to add.
function raiseRows<C>(
  todos: ScoreTodo[],
  credits: CreditsRow | undefined,
  card: C | null,
): (ScoreTodo | CreditsRow | C)[] {
  const tail: (CreditsRow | C)[] = [
    ...(credits === undefined ? [] : [credits]),
    ...(card === null ? [] : [card]),
  ]
  return [
    ...todos.filter((t) => t.points > 0).slice(0, RAISE_ROWS - tail.length),
    ...tail,
  ]
}

function firstScore(
  catalog: Catalog,
  core: Core,
  input: ScoreInput,
  today: string,
  options: ScoreOptions,
): FirstScore {
  const {
    cards,
    scored,
    wallet,
    report,
    projected,
    simulate,
    full,
    net,
    next,
    fromScratch,
    scratch,
    withYours,
    withCard,
    scratchNet,
    yardstick,
    score,
  } = core
  const name = options.cardName ?? ((id: string) => cardName(catalog, id))

  const todos = todoDrafts(catalog, projected, report, scored, today, name)
    .map(({ change, ...t }): ScoreTodo => {
      const after = simulate(
        asSetUp(catalog, projected, report, scored, today, change),
      ).net
      return {
        ...t,
        points: Math.max(0, scoreOf(after, yardstick) - score),
        dollars: after - net,
      }
    })
    .filter((t) => Math.round(t.dollars) > 0)
    .sort(
      (a, b) =>
        b.points - a.points ||
        b.dollars - a.dollars ||
        a.id.localeCompare(b.id),
    )

  const choices = wallet.cards.flatMap((held) => {
    const card = catalog.cards.find((c) => c.id === held.id)
    return card
      ? creditChoices(
          catalog,
          card,
          yearAhead(catalog, card, held, today),
          today,
          input.valuations,
        ).map((c) => ({ ...c, cardId: held.id }))
      : []
  })
  const open = choices.filter((c) => c.answer === null)
  const credits: CreditsRow | undefined =
    open.length > 0
      ? {
          kind: 'credits',
          title: answerCreditsText(
            open.length,
            open.filter((c) => c.night).length,
          ),
          unanswered: open.length,
          cardIds: [...new Set(open.map((c) => c.cardId))],
        }
      : undefined

  return {
    score,
    rank: rankOf(score),
    next: nextRank(score),
    cards: cards.length,
    net,
    netSetUp: full.net,
    yardstick,
    yardstickKind: withCard > scratchNet + EPSILON ? 'add' : 'scratch',
    scratch,
    scratchWithYours: withYours,
    creditsUnanswered: open.length,
    rows: {
      setUp: {
        points: Math.max(0, scoreOf(full.net, yardstick) - score),
        todos: todos.length,
      },
      credits: {
        used: choices.filter((c) => c.answer === 'used').length,
        skipped: choices.filter((c) => c.answer === 'skipped').length,
        unanswered: open.length,
        dollars: full.heldCredits,
      },
      cards: { points: null, cardId: next?.cardId ?? null },
    },
    todos,
    cardPoints: null,
    // Shown until its points say otherwise, as they rarely do.
    raise: raiseRows(
      todos,
      credits,
      next === null
        ? null
        : {
            kind: 'card' as const,
            title: CARD_TO_ADD_TITLE,
            cardId: next.cardId,
            dollars: next.gain,
            points: null,
            done: doneOf(catalog, next, today),
          },
    ),
    pending:
      next === null
        ? null
        : {
            cardId: next.cardId,
            picks: next.picks,
            gain: next.gain,
            scratch: fromScratch,
          },
  }
}

// A first score finished with its card to add's points.
export function withCardPoints(
  first: FirstScore,
  added: CardToAdd | null,
): WalletScore {
  const { pending: _pending, ...rest } = first
  // Never offered to raise a score it would lower; the Cards row still names
  // it, since it adds CARD_TO_ADD_LINE in dollars.
  const card = added !== null && added.points >= 0 ? added : null
  return {
    ...rest,
    rows: {
      ...first.rows,
      cards: { points: card?.points ?? 0, cardId: first.rows.cards.cardId },
    },
    cardPoints:
      card === null
        ? []
        : [{ cardId: card.cardId, points: card.points, dollars: card.dollars }],
    raise: raiseRows(
      first.todos,
      first.raise.find((r): r is CreditsRow => r.kind === 'credits'),
      card === null
        ? null
        : { kind: 'card' as const, title: CARD_TO_ADD_TITLE, ...card },
    ),
  }
}

export function walletScore(
  catalog: Catalog,
  input: ScoreInput,
  today: string,
  spending: Spending,
  options: ScoreOptions = {},
): WalletScore | null {
  const memo = options.memo ?? true
  const core = scoreCore(catalog, input, today, spending, options.scratch, memo)
  if (core === null) return null
  const { next, scored, score, fromScratch } = core
  return withCardPoints(
    firstScore(catalog, core, input, today, options),
    next === null
      ? null
      : cardToAdd(
          catalog,
          scored,
          next,
          score,
          fromScratch,
          today,
          spending,
          memo,
        ),
  )
}

// The score without the card to add's points: its number and every row
// sooner, for a screen that shows them first.
export function walletScoreFirst(
  catalog: Catalog,
  input: ScoreInput,
  today: string,
  spending: Spending,
  options: ScoreOptions = {},
): FirstScore | null {
  const core = scoreCore(
    catalog,
    input,
    today,
    spending,
    options.scratch,
    options.memo ?? true,
  )
  return core === null ? null : firstScore(catalog, core, input, today, options)
}

// The card to add's points for a first score of the same input: the second
// search. With `kept`, only when that search is kept already (undefined
// otherwise), as after a credit answer.
export function cardToAddPoints(
  catalog: Catalog,
  input: ScoreInput,
  today: string,
  spending: Spending,
  first: FirstScore,
  options: { memo?: boolean; kept?: boolean } = {},
): CardToAdd | null | undefined {
  const next = first.pending
  if (next === null) return null
  const scored: ScoreInput = { ...input, cards: known(catalog, input) }
  const memo = options.memo ?? true
  if (
    options.kept === true &&
    !(
      memo &&
      searchKept(
        catalog,
        withAdded(catalog, scored, next, today),
        today,
        spending,
      )
    )
  )
    return undefined
  return cardToAdd(
    catalog,
    scored,
    next,
    first.score,
    next.scratch,
    today,
    spending,
    memo,
  )
}

// ---------- words ----------

export const CARD_TO_ADD_TITLE = 'A card to add'

// "Answer 2 credits", "Answer 1 free night".
export function answerCreditsText(count: number, nights = 0): string {
  const noun =
    nights === 0
      ? count === 1
        ? 'credit'
        : 'credits'
      : nights === count
        ? count === 1
          ? 'free night'
          : 'free nights'
        : 'credits and free nights'
  return `Answer ${String(count)} ${noun}`
}

// The badge, which shows the rank and never the score: "earnrate 4x".
export const rankLabel = (rank: ScoreRank) => `earnrate ${rank}`

// What a screen reader says for the badge, so a rank never reads as a rate.
export const rankSpokenLabel = (rank: ScoreRank) => `earnrate rank ${rank}`

// "2 points to 5x"; null at 10x.
export function toNextRankText(s: Pick<WalletScore, 'next'>): string | null {
  if (s.next === null) return null
  const { points, rank } = s.next
  return `${String(points)} ${points === 1 ? 'point' : 'points'} to ${rank}`
}

export const pointsText = (points: number) => `+${String(points)}`

// "Activate Chase Freedom Flex this quarter · +3", "Answer 2 credits", and
// "A card to add" when it adds under a point.
export const raiseRowText = (row: RaiseRow) =>
  row.kind === 'credits' || row.points === 0
    ? row.title
    : `${row.title} · ${pointsText(row.points)}`

export const scoreShareTitle = (score: number) =>
  `My earnrate score: ${String(score)}`

export const OUT_OF_100 = 'out of 100'

export const NOT_A_CREDIT_SCORE =
  "It's not a credit score: it rates what your cards earn."

type YardstickParts = Pick<
  WalletScore | FirstScore,
  'net' | 'netSetUp' | 'yardstickKind' | 'rows' | 'raise'
>

// What the wallet's own yardstick adds to it, as the sentence and "How
// it's worked out" both say it: "with your to-do done and the best card
// added". Null when it adds neither. The figure has every to-do done, so it
// names a count only when the raise-it list shows every one of them.
export function yardstickWith(s: YardstickParts): string | null {
  const card = s.rows.cards.cardId !== null
  const todos = s.raise.filter((r) => r.kind === 'todo').length
  const gap = Math.round(s.netSetUp) > Math.round(s.net)
  const done = !gap
    ? null
    : todos === 0 || todos < s.rows.setUp.todos
      ? 'everything set up'
      : todos === 1
        ? 'your to-do done'
        : `your ${String(todos)} to-dos done`
  if (card)
    return done
      ? `with ${done} and the best card added`
      : 'with the best card added'
  return done ? `with ${done}` : null
}

// The one sentence behind the number: "Your cards, as set up today, earn
// $1,768 a year after fees. With your to-do done and the best card added,
// they'd earn $1,869." Never a minus: a wallet that costs more than it
// earns says so.
export function scoreSentence(
  s: Pick<
    WalletScore | FirstScore,
    | 'score'
    | 'cards'
    | 'net'
    | 'netSetUp'
    | 'yardstick'
    | 'yardstickKind'
    | 'scratch'
    | 'scratchWithYours'
    | 'rows'
    | 'raise'
  >,
): string {
  const one = s.cards === 1
  const subject = one ? 'Your card' : 'Your cards'
  const n = Math.round(s.net)
  const first =
    n > 0
      ? `${subject}, as set up today, ${one ? 'earns' : 'earn'} ${wholeDollars(n)} a year after fees.`
      : n < 0
        ? `${subject}, as set up today, ${one ? 'costs' : 'cost'} ${wholeDollars(-n)} a year after fees.`
        : `${subject}, as set up today, ${one ? 'earns' : 'earn'} about what ${one ? 'its fee costs' : 'their fees cost'}.`
  // Always the person's cards: "Your card … it'd", "Your cards … they'd".
  const they = one ? "it'd" : "they'd"
  const two = s.scratch.cardIds.length === 2
  const best = two ? 'the best two cards' : 'the best card'
  const added = yardstickWith(s)
  const second =
    s.yardstickKind === 'scratch'
      ? s.scratchWithYours
        ? s.score === 100
          ? "That's as much as it'd earn with the best card to add next to it."
          : `With the best card to add next to yours, they'd earn ${wholeDollars(s.yardstick)}, counting no credits.`
        : s.score === 100
          ? `That's as much as ${best} for this spending would earn.`
          : `Swapped for ${best} for this spending, from every card earnrate knows, ${they} earn ${wholeDollars(s.yardstick)}, counting no credits.`
      : added !== null
        ? `${capitalize(added)}, ${they} earn ${wholeDollars(s.yardstick)}.`
        : `No card earnrate knows would add ${wholeDollars(CARD_TO_ADD_LINE)} a year to ${one ? 'it' : 'them'}.`
  return `${first} ${second}`
}
