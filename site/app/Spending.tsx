import { Fragment, type ComponentChildren } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import { HALF_CENT } from '../../src/engine/compare.ts'
import type { Picks } from '../../src/engine/explore.ts'
import { followingOwnLink } from './add-from-link.ts'
import { CardArt } from './CardArt.tsx'
import { CardText, MEMBER_CARDS } from './CardLink.tsx'
import { debouncer } from './debounce.ts'
import {
  answerFor,
  jobFor,
  readyAnswer,
  type Answer as FindAnswer,
} from './find/run.ts'
import { track } from './track.ts'
import { localToday } from '../../src/engine/periods.ts'
import {
  ifMemberLines,
  membershipName,
  placedAmong,
} from '../../src/engine/memberships.ts'
import { offerTerms, type OfferSummary } from '../../src/engine/offers.ts'
import {
  byNet,
  countedLines,
  nothingCounted,
  resolveSpendLines,
  spendLineFor,
  TYPICAL_MONTHLY_SPEND,
  type CatalogSimulation,
  type PairSimulation,
  type Simulation,
} from '../../src/engine/simulate.ts'
import {
  currencyName,
  ifCreditsUsedText,
  listed,
  midSentence,
  minimumSpendText,
  costsFigure,
  pairCreditsUsedText,
  withArticle,
  earnsYearlyText,
  groupedNotes,
} from '../../src/engine/text.ts'
import {
  BONUS_BELOW_IRS_FEE,
  BONUS_OUT_OF_REACH,
  BONUS_UNLIKELY,
  backBeforeFeesText,
  backBeforeFeeText,
  feesText,
  firstYearText,
  HOW_CALCULATED,
  HOW_SETUPS,
  noPairBeatsText,
  offerAsOfText,
  pairParts as sharedPairParts,
  picksText as sharedPicksText,
  sameResultText,
  SINGLE_CARD,
  spendingBasisText,
  splitParts,
  tiesText,
  TWO_CARDS,
  welcomeOfferText,
} from '../../src/engine/next-card-text.ts'
import { feeLabel, shortName, wholeDollars } from './format.ts'
import { costMark } from './return-text.ts'
import {
  spendingLine,
  type SpendingRangeId,
} from '../../src/engine/spending-range.ts'
import { NO_CARD_YET } from '../../src/engine/offer-worth-text.ts'
import {
  amountsFor,
  loadSpendingBasis,
  RANGE_KEY,
  rangeRows,
  saveRange,
  type SpendingBasis,
} from './spending-range.ts'
import {
  isTypicalRows,
  saveSpendingRows,
  SPENDING_KEY,
  type Row as SpendingRow,
} from './spending-rows.ts'
import { SpendingAsk } from './SpendingAsk.tsx'
import type { Settings } from './settings.ts'
import { MonthAskField } from './MonthAsk.tsx'
import { NewCard } from './NewCard.tsx'
import { SUGGESTIONS } from './BestFor.tsx'
import { Suggestions } from './Suggestions.tsx'
import { suggestionsFor } from './suggest.ts'
import type { Outcome, WalletOp } from './sync.ts'
import type { Wallet } from '../../src/schema/wallet.ts'

export type Row = SpendingRow

const typicalRows = (): Row[] => TYPICAL_MONTHLY_SPEND.map((t) => ({ ...t }))

export const lineFor = (what: string, monthly: number) =>
  spendLineFor(catalog, what, monthly)

// How long typing pauses before the answer is worked out again.
const SETTLE_MS = 250

// Rows shown before "Show more", and how many it shows: the top three of
// each ranking, the first a size up, then the rest.
const SHOWN = 3
const MORE = 10

const picksText = (cardId: string, picks: Picks) =>
  sharedPicksText(catalog, cardId, picks)

const pairKey = (sim: Simulation) => sim.cards.map((c) => c.cardId).join('+')

function Split({ sim }: { sim: Simulation }) {
  return (
    <ul class="split">
      {splitParts(catalog, sim).map(({ id, covers }) => (
        <li key={id}>
          <strong>{shortName(id)}</strong> for {covers}
        </li>
      ))}
    </ul>
  )
}

// The lines a card's rate counts only through its own travel site, short:
// "Flights and hotels booked through Capital One Travel", or with the pair's
// card named, "Hotels booked through Capital One Travel with the Venture X".
// The full reminder is in the notes.
function SiteLines({ sim, named }: { sim: Simulation; named: boolean }) {
  const groups: { key: string; labels: string[]; text: string }[] = []
  for (const line of sim.lines)
    for (const t of line.through ?? []) {
      const key = `${t.cardId} ${t.site} ${String(t.prepaid)}`
      const text = `${t.site}${t.prepaid ? ', prepaid' : ''}${named ? ` with the ${shortName(t.cardId)}` : ''}`
      const group = groups.find((g) => g.key === key)
      if (group) group.labels.push(line.label)
      else groups.push({ key, labels: [line.label], text })
    }
  if (groups.length === 0) return null
  return (
    <>
      {groups.map((g) => (
        <p class="muted small" key={g.key}>
          {listed(g.labels.map((l, j) => (j === 0 ? l : midSentence(l))))}{' '}
          booked through {g.text}
        </p>
      ))}
    </>
  )
}

// The first year with the card's welcome offer, when it differs from the
// yearly figure shown beside it.
function firstYear(offer: OfferSummary | undefined, net: number) {
  const yearOne = offer?.plan?.yearOne
  return yearOne === undefined ||
    offer?.ineligible != null ||
    Math.round(yearOne) === Math.round(net)
    ? null
    : yearOne
}

const pairParts = (sim: Simulation) => sharedPairParts(catalog, sim)

// Stand-ins for text still being worked out, a line each, so the answer
// takes about the room they held.
// `mid` and `wide` are how many lines the text takes on wider screens.
function Lines({
  n,
  mid = n,
  wide = mid,
}: {
  n: number
  mid?: number
  wide?: number
}) {
  return (
    <span class="skel" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <span
          key={i}
          class={
            i >= mid
              ? 'skel-past-mid'
              : i >= wide
                ? 'skel-past-wide'
                : undefined
          }
        >
          {'\u00a0'}
        </span>
      ))}
    </span>
  )
}

// The top rows' shapes in typical spending's answer at phone width: lines
// of name and fee, whether a first-year figure sits under the amount, and
// the lines a travel site takes under the row.
const SKEL_SINGLES: (SkelShape & { site?: Shape })[] = [
  {
    name: { n: 2, mid: 2, wide: 1 },
    fee: { n: 2, mid: 2, wide: 1 },
    first: true,
  },
  { name: 1, fee: 1, site: 1 },
  { name: 1, fee: 1, first: true, site: 1 },
]
const SKEL_PAIRS: (SkelShape & { site?: Shape })[] = [
  { name: { n: 3, mid: 3, wide: 1 }, site: { n: 2, mid: 1 } },
  { name: { n: 3, mid: 3, wide: 1 }, site: { n: 2, mid: 1 } },
  { name: { n: 3, mid: 3, wide: 1 }, site: { n: 2, mid: 1 } },
]
// The best pair's split under it.
const SKEL_SPLIT = { n: 4, mid: 3, wide: 2 }
// A new card's answer is two titled groups: worth keeping, and just for the
// bonus.
const SKEL_GROUPS = ['keep', 'bonus']
// A new card's top rows: each one's offer takes a line or two under it.
const SKEL_ADDITIONS = [
  { name: { n: 2, mid: 1 }, fee: 1 },
  { name: { n: 2, mid: 1 }, fee: 1 },
]

// A result row before the answer is in.
// Lines of text at phone, mid and wide widths, or the same at all three.
type Shape = number | { n: number; mid?: number; wide?: number }
const lines = (shape: Shape) =>
  typeof shape === 'number' ? { n: shape } : shape

type SkelShape = { name: Shape; fee?: Shape; first?: boolean }

function SkelRow({
  rank,
  name,
  fee = 1,
  first = false,
  pair = false,
}: SkelShape & { rank: number; pair?: boolean }) {
  return (
    <div class="result-top" aria-hidden="true">
      <span class="rank">{rank}</span>
      {pair ? (
        <span class="art-pair">
          <span class="card-art skel-art" />
          <span class="card-art skel-art" />
        </span>
      ) : (
        <span class="card-art skel-art" />
      )}
      <span class="result-name">
        <strong>
          <Lines {...lines(name)} />
        </strong>
        <span class="muted">
          <Lines {...lines(fee)} />
        </span>
      </span>
      <span class="rate skel-rate">
        <Lines n={1} />
        {first ? (
          <small class="first-year">
            <Lines n={2} mid={1} />
          </small>
        ) : null}
      </span>
    </div>
  )
}

type Shown = {
  basis: SpendingBasis
  found: FindAnswer
  result: CatalogSimulation | null
  offers: Map<string, OfferSummary>
}

function shownAnswer(
  basis: SpendingBasis,
  found: FindAnswer | null,
): Shown | null {
  return found
    ? {
        basis,
        found,
        result: found.result,
        offers: new Map(found.offers.map((o) => [o.cardId, o])),
      }
    : null
}

export type FindMode = 'add' | 'scratch'

const MODES: { mode: FindMode; label: string; none?: string }[] = [
  { mode: 'add', label: 'A new card for my wallet', none: 'A new card' },
  { mode: 'scratch', label: 'Best cards from scratch' },
]

// What one card adds to the saved wallet (or, with none, to a no-fee card),
// or the best cards from scratch.
function ModeSwitch({
  hasCards,
  mode,
  onMode,
}: {
  hasCards: boolean
  mode: FindMode
  onMode: (mode: FindMode) => void
}) {
  return (
    <div class="segments find-mode" role="radiogroup" aria-label="Which cards">
      {MODES.map((m) => (
        <label key={m.mode}>
          <input
            type="radio"
            name="find-mode"
            checked={mode === m.mode}
            onChange={() => onMode(m.mode)}
          />
          {hasCards ? m.label : (m.none ?? m.label)}
        </label>
      ))}
    </div>
  )
}

// "Yours", on a card the visitor holds: data-*, never a class.
const Yours = ({ held }: { held: boolean }) =>
  held ? <span data-yours="">Yours</span> : null

export function Spending({
  settings,
  saved,
  wallet,
  filters,
  mode,
  onMode,
  perform,
  locked,
}: {
  settings: Settings
  saved: Wallet
  wallet: Wallet | null
  filters: ComponentChildren
  mode: FindMode
  onMode: (mode: FindMode) => void
  perform: (op: WalletOp) => Promise<Outcome>
  locked: boolean
}) {
  const [basis, setBasis] = useState<SpendingBasis>(loadSpendingBasis)
  // Spending saved in another tab shows here too, so this tab's next change
  // starts from it.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === SPENDING_KEY || e.key === RANGE_KEY || e.key === null)
        setBasis(loadSpendingBasis())
    }
    addEventListener('storage', onStorage)
    return () => removeEventListener('storage', onStorage)
  }, [])
  const today = localToday()
  const hasCards = (wallet?.cards.length ?? 0) > 0
  // A new card, or the best cards from scratch.
  const adding = mode === 'add'
  // With no cards saved: compare with no card at all.
  const [startingOut, setStartingOut] = useState(false)
  const heldIds = useMemo(
    () => new Set(wallet?.cards.map((c) => c.id) ?? []),
    [wallet],
  )
  const jobOf = (b: SpendingBasis) =>
    jobFor(b, settings, saved, today, adding, startingOut)
  // The answer on screen and the spending it's for, from the start when the
  // home page worked it out before the tab opened. Each card alone, as the
  // next-card planner values it, comes with it: the same spending all on
  // it, with its welcome offer in the first year.
  const [answer, setAnswer] = useState<Shown | null>(() =>
    shownAnswer(basis, readyAnswer(jobOf(basis))),
  )
  // The spending the answer is for. Null until the tab has painted, so it
  // shows before the first answer is worked out.
  const [settled, setSettled] = useState<SpendingBasis | null>(() =>
    answer ? basis : null,
  )
  const settle = useMemo(() => debouncer(SETTLE_MS), [])
  useEffect(() => {
    setSettled(basis)
    return () => settle.cancel()
  }, [])
  // The amounts by category: a range's own until one is changed, which
  // saves them all and drops the range.
  const rows = useMemo(
    () => (basis.range === null ? basis.rows : rangeRows(basis.range)),
    [basis],
  )
  // Typing waits for a pause before the answer is worked out again; other
  // changes don't.
  const change = (next: SpendingBasis, typing = false) => {
    setBasis(next)
    saveSpendingRows(next.rows)
    saveRange(next.range)
    if (typing) settle.run(() => setSettled(next))
    else {
      settle.cancel()
      setSettled(next)
    }
  }
  const setRows = (next: Row[], typing = false) =>
    change({ rows: next, range: null }, typing)
  const pickRange = (range: SpendingRangeId) => {
    track('spending-edit')
    change({ rows: typicalRows(), range })
  }
  const [newRow, setNewRow] = useState('')
  const [moreSingles, setMoreSingles] = useState(false)
  const [morePairs, setMorePairs] = useState(false)
  // Cards a card or comparison page asked about (#spending&card=<id>, or
  // #wallet&whatif=<id> for what it adds to the wallet): shown with their
  // rank even below the top ones, the first one open.
  const [focus] = useState(() => {
    const hash = new URLSearchParams(location.hash.slice(1))
    return [...hash.getAll('card'), ...hash.getAll('whatif')].filter((id) =>
      catalog.cards.some((c) => c.id === id),
    )
  })
  useEffect(() => {
    if (focus.length > 0) track(adding ? 'page-whatif' : 'page-spending')
  }, [focus])
  // The open row: a card id, or a pair's ids joined with "+".
  const [open, setOpen] = useState<string | null>(focus[0] ?? null)
  const toggle = (key: string) => setOpen(open === key ? null : key)
  useEffect(() => {
    if (settled === null) return
    // A newer answer stops this one; the one on screen stays until it's in.
    return answerFor(catalog, jobOf(settled), (a) =>
      setAnswer((was) =>
        was?.found === a && was.basis === settled
          ? was
          : shownAnswer(settled, a),
      ),
    )
  }, [settled, settings, saved, today, adding, startingOut])
  const working = settled !== basis || answer?.basis !== settled
  const result = answer?.result ?? null
  const offers = answer?.offers ?? new Map<string, OfferSummary>()
  // What the answer on screen is for, or before the first one, the spending.
  const { rows: shown, range: shownRange } = answer?.basis ?? settled ?? basis
  const typical = isTypicalRows(shown) && shownRange === null
  const lines = useMemo(
    () =>
      resolveSpendLines(
        catalog,
        shown.map((r) => lineFor(r.what, r.monthly)),
      ),
    [shown],
  )
  const unknown = lines.filter((l) => l.merchant.source === 'none')
  const known = useMemo(
    () => lines.filter((l) => l.merchant.source !== 'none'),
    [lines],
  )
  const leftOut = useMemo(() => nothingCounted(catalog, known), [known])
  // Known before it's worked out: the answer has no result for this.
  const nothing = known.length === 0 || leftOut !== null
  // Nothing shown yet: the answer's parts hold its room.
  const pending = answer === null && !nothing
  const shownSingles = moreSingles ? MORE : SHOWN
  const shownPairs = morePairs ? MORE : SHOWN
  const members = result
    ? ifMemberLines(
        catalog,
        placedAmong(
          result.membersOnly,
          result.singles,
          shownSingles,
          byNet,
        ).map((s) => ({
          membership: s.membership,
          text: `${shortName(s.cards[0]?.cardId ?? '')} ${earnsYearlyText(s.net)}`,
        })),
      )
    : []
  const total = rows.reduce((sum, r) => sum + r.monthly, 0)
  const monthly = countedLines(catalog, known).reduce(
    (sum, l) => sum + l.monthly,
    0,
  )
  const amounts = useMemo(
    () => amountsFor(catalog, { rows: shown, range: shownRange }, known),
    [shown, shownRange, known],
  )
  const single = result?.singles[0]
  const ranked = pending || (result !== null && single !== undefined)
  const pair = result?.pairs[0]
  // A pair is worth showing first only when it beats the best card alone.
  const pairBetter =
    pair !== undefined && single !== undefined && pair.net - single.net >= 0.5
  const ties =
    result && single
      ? result.singles.filter(
          (s) => s !== single && Math.abs(s.net - single.net) < HALF_CENT,
        ).length
      : 0
  // The first answer scrolls to a card a page asked about.
  const scrolled = useRef(false)
  useEffect(() => {
    if (scrolled.current || focus.length === 0 || !result) return
    scrolled.current = true
    requestAnimationFrame(() => {
      document
        .querySelector(`[data-single="${CSS.escape(focus[0] ?? '')}"]`)
        ?.scrollIntoView({ block: 'center' })
    })
  }, [focus, result])
  const notes = result
    ? groupedNotes([
        ...result.singles.slice(0, 3).flatMap((s) => s.notes),
        ...result.pairs.slice(0, 3).flatMap((s) => s.notes),
      ])
    : []

  const singleRow = (s: Simulation, rank: number) => {
    const card = s.cards[0]
    if (!card) return null
    const picks = picksText(card.cardId, card.picks)
    const held = heldIds.has(card.cardId)
    const offer = held ? undefined : offers.get(card.cardId)
    const first = firstYear(offer, s.net)
    const minimum = offer?.plan?.minimumSpend
    const isOpen = open === card.cardId
    return (
      // Keyed by rank, so a new answer changes the rows in place.
      <li
        class={rank === 1 ? 'result hero' : 'result'}
        key={rank}
        data-single={card.cardId}
        data-held={held ? '' : undefined}
      >
        <button
          type="button"
          class="result-top result-toggle"
          aria-expanded={isOpen}
          onClick={() => toggle(card.cardId)}
        >
          <span class="rank">{rank}</span>
          <CardArt id={card.cardId} />
          <span class="result-name">
            <strong>
              {shortName(card.cardId)}
              <Yours held={held} />
            </strong>
            <span class="muted">
              {feeLabel(card.cardId)}
              {rank === 1 && ties > 0 ? ` · ${tiesText(ties)}` : ''}
            </span>
          </span>
          <span class="rate" data-cost={costMark(s.net)}>
            {costsFigure(s.net)}
            <small>/yr</small>
            {first !== null ? (
              <small class="first-year">{firstYearText(first)}</small>
            ) : offer?.ineligible ? (
              <small class="first-year">{BONUS_UNLIKELY}</small>
            ) : minimum && !minimum.reachable ? (
              <small class="first-year">
                {minimum.irsFee === undefined
                  ? BONUS_OUT_OF_REACH
                  : BONUS_BELOW_IRS_FEE}
              </small>
            ) : null}
          </span>
        </button>
        <SiteLines sim={s} named={false} />
        {isOpen ? <p class="muted">{backBeforeFeeText(s.rewards)}</p> : null}
        {isOpen && offer ? (
          <p class="muted">
            {welcomeOfferText(
              offerTerms(offer, currencyName(catalog, offer.currency)),
            )}
            {minimum && minimum.reachable
              ? ` ${minimumSpendText(offer.spend, offer.months, minimum, typical)}`
              : ''}
          </p>
        ) : null}
        {isOpen && offer && minimum && !minimum.reachable ? (
          <p class="warn">
            {minimumSpendText(offer.spend, offer.months, minimum, typical)}
          </p>
        ) : null}
        {isOpen && offer?.ineligible ? (
          <p class="warn">{offer.ineligible}</p>
        ) : null}
        {isOpen && offer?.eligibilityNote ? (
          <p class="muted">
            {offer.eligibilityNote}
            {offer.monthAsk && wallet && !locked ? (
              <>
                {' '}
                <MonthAskField
                  wallet={wallet}
                  ask={offer.monthAsk}
                  onChange={perform}
                />
              </>
            ) : null}
          </p>
        ) : null}
        {isOpen && picks ? <p class="muted">{picks}</p> : null}
        {isOpen
          ? s.credits
              .filter((c) => !c.held)
              .map((c) => (
                <p class="muted" key={c.cardId}>
                  {ifCreditsUsedText(c, s.netIfCreditsUsed)}
                </p>
              ))
          : null}
        {isOpen && offer ? (
          <p class="muted">
            {offerAsOfText(offer)}
            {offer.note ? ` ${offer.note}` : ''}
          </p>
        ) : null}
        {isOpen ? (
          <div class="row-buttons">
            <a class="row-link" href={`/cards/${card.cardId}`}>
              See card details
            </a>
            {held ? null : (
              <a
                class="row-link primary"
                href={`#wallet&add=${card.cardId}`}
                onClick={() => followingOwnLink(`#wallet&add=${card.cardId}`)}
              >
                Add to my wallet
              </a>
            )}
          </div>
        ) : null}
      </li>
    )
  }

  const pairRow = (p: PairSimulation, rank: number) => {
    const isOpen = open === pairKey(p)
    const parts = pairParts(p)
    return (
      <li class={rank === 1 ? 'result hero' : 'result'} key={rank}>
        <button
          type="button"
          class="result-top result-toggle"
          aria-expanded={isOpen}
          onClick={() => toggle(pairKey(p))}
        >
          <span class="rank">{rank}</span>
          <span class="art-pair">
            {p.cards.map((c) => (
              <CardArt id={c.cardId} key={c.cardId} />
            ))}
          </span>
          <span class="result-name">
            <strong>
              {p.cards.map((c, i) => (
                <Fragment key={c.cardId}>
                  {i > 0 ? ' + ' : ''}
                  {shortName(c.cardId)}
                  <Yours held={heldIds.has(c.cardId)} />
                </Fragment>
              ))}
            </strong>
            <span class="muted">{feesText(p.annualFees)}</span>
          </span>
          <span class="rate" data-cost={costMark(p.net)}>
            {costsFigure(p.net)}
            <small>/yr</small>
          </span>
        </button>
        {/* The best pair says how it splits the spending without a tap. */}
        {rank === 1 && parts.length === 2 ? (
          <p class="muted pair-split">
            {parts.map((part, i) => (
              <Fragment key={part.id}>
                {i > 0 ? '; ' : ''}
                {shortName(part.id)} for {part.covers}
              </Fragment>
            ))}
          </p>
        ) : null}
        <SiteLines sim={p} named />
        {isOpen ? <p class="muted">{backBeforeFeesText(p.rewards)}</p> : null}
        {isOpen && rank !== 1 ? <Split sim={p} /> : null}
        {isOpen && p.otherCredits > 0 ? (
          <p class="muted">
            {pairCreditsUsedText(
              p.credits.filter((c) => !c.held).map((c) => shortName(c.cardId)),
              p.otherCredits,
              p.netIfCreditsUsed,
              p.credits.some((c) => !c.held && c.nights > 0),
              p.credits.some((c) => !c.held && c.mixed),
            )}
          </p>
        ) : null}
        {isOpen && p.alternatives.length > 0 ? (
          <p class="muted">
            <CardText
              text={sameResultText(p.alternatives.map(shortName))}
              ids={p.alternatives}
            />
          </p>
        ) : null}
        {isOpen ? (
          <div class="row-buttons">
            {p.cards.map((c) => (
              <a class="row-link" href={`/cards/${c.cardId}`} key={c.cardId}>
                See {shortName(c.cardId)}
              </a>
            ))}
          </div>
        ) : null}
      </li>
    )
  }

  const suggested = suggestionsFor(newRow, SUGGESTIONS).filter(
    (name) => !rows.some((r) => r.what === name),
  )
  const add = (text: string) => {
    const what = text.trim()
    if (what === '' || rows.some((r) => r.what === what)) return
    setRows([...rows, { what, monthly: 100 }])
    setNewRow('')
  }

  const update = (i: number, monthly: number) =>
    setRows(
      rows.map((r, j) => (j === i ? { ...r, monthly } : r)),
      true,
    )

  const singlesLeft = result ? Math.min(MORE, result.singles.length) - SHOWN : 0
  const pairsLeft = result
    ? Math.min(MORE, result.pairs.length) - (pairBetter ? SHOWN : 0)
    : 0

  const skelRows = (pairs: boolean) =>
    (pairs ? SKEL_PAIRS : SKEL_SINGLES).map(({ site, ...shape }, i) => (
      <li class={i === 0 ? 'result hero' : 'result'} key={i + 1}>
        <SkelRow rank={i + 1} pair={pairs} {...shape} />
        {pairs && i === 0 ? (
          <p class="muted pair-split">
            <Lines {...SKEL_SPLIT} />
          </p>
        ) : null}
        {site === undefined ? null : (
          <p class="muted small">
            <Lines {...(typeof site === 'number' ? { n: site } : site)} />
          </p>
        )}
      </li>
    ))
  const skelMore = (
    <div class="more skel-more" aria-hidden="true">
      <Lines n={1} />
    </div>
  )

  const own = !isTypicalRows(basis.rows)
  // The spending as it stands, ahead of the answer still on its way.
  const now = useMemo(
    () =>
      amountsFor(
        catalog,
        basis,
        own
          ? resolveSpendLines(
              catalog,
              basis.rows.map((r) => lineFor(r.what, r.monthly)),
            ).filter((l) => l.merchant.source !== 'none')
          : [],
      ),
    [basis],
  )
  const asking = adding && !own && basis.range === null
  const spendingAsk = (
    <SpendingAsk
      asking={asking}
      answer={
        adding || basis.range !== null ? (
          spendingLine(now)
        ) : (
          <>
            <span class="basis">{spendingBasisText(typical, monthly)}</span>{' '}
            Change it
          </>
        )
      }
      picked={basis.range}
      own={own}
      forced={nothing}
      onPick={pickRange}
    >
      <p class="muted">
        Roughly what you spend each month. Change the numbers, remove what
        doesn't apply, or add stores.
      </p>
      <ul class="spend">
        {rows.map((r, i) => (
          <li key={r.what}>
            <label for={`spend-${String(i)}`}>{r.what}</label>
            <span class="dollar">
              $
              <input
                id={`spend-${String(i)}`}
                type="number"
                inputMode="numeric"
                min="0"
                step="10"
                value={r.monthly}
                onInput={(e) => {
                  track('spending-edit')
                  update(i, Math.max(0, Number(e.currentTarget.value) || 0))
                }}
                onBlur={() => settle.flush()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') settle.flush()
                }}
              />
            </span>
            <button
              type="button"
              class="remove"
              aria-label={`Remove ${r.what}`}
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <form
        class="ask small"
        onSubmit={(e) => {
          e.preventDefault()
          add(newRow)
        }}
      >
        <label class="visually-hidden" for="spend-add">
          Add a store or category
        </label>
        <input
          id="spend-add"
          type="text"
          placeholder="Add a store or category"
          autocomplete="off"
          value={newRow}
          onInput={(e) => setNewRow(e.currentTarget.value)}
        />
        <button type="submit">Add</button>
      </form>
      {suggested.length > 0 ? (
        <Suggestions names={suggested} onPick={add} />
      ) : null}
      <p class="total">
        {wholeDollars(total)} a month · {wholeDollars(total * 12)} a year
      </p>
      {!own && basis.range === null ? null : (
        <p class="reset-typical">
          <button
            type="button"
            class="link"
            onClick={() => setRows(typicalRows())}
          >
            Use typical amounts
          </button>
        </p>
      )}
    </SpendingAsk>
  )

  return (
    <div>
      <ModeSwitch hasCards={hasCards} mode={mode} onMode={onMode} />
      {unknown.length > 0 ? (
        <p class="callout">
          earnrate doesn't know{' '}
          {listed(unknown.map((l) => `“${l.merchant.input}”`))}, so the results
          leave {unknown.length === 1 ? 'it' : 'them'} out. Use a category like
          dining or groceries instead.
        </p>
      ) : null}
      {leftOut !== null ? <p class="callout">{leftOut}</p> : null}
      {spendingAsk}
      {adding && !hasCards ? (
        <p class="spend-first">
          <button
            type="button"
            class="chip"
            aria-pressed={startingOut}
            onClick={() => setStartingOut(!startingOut)}
          >
            {NO_CARD_YET}
          </button>
        </p>
      ) : null}
      {adding ? (
        nothing ? null : (
          <NewCard
            wallet={saved}
            additions={answer?.found.additions ?? null}
            spending={amounts}
            working={working}
            startingOut={startingOut}
            locked={locked}
            onChange={(op) => void perform(op)}
            focus={focus}
            skeleton={SKEL_GROUPS.map((group) => (
              <Fragment key={group}>
                <h3>
                  <Lines n={1} />
                </h3>
                <ol class="result-list">
                  {SKEL_ADDITIONS.map((shape, i) => (
                    <li class={i === 0 ? 'result hero' : 'result'} key={i + 1}>
                      <SkelRow rank={i + 1} {...shape} />
                      <p>
                        <Lines n={3} mid={2} />
                      </p>
                    </li>
                  ))}
                </ol>
                {skelMore}
              </Fragment>
            ))}
          />
        )
      ) : ranked ? (
        <section class="results" aria-busy={working}>
          <h3>{SINGLE_CARD}</h3>
          <ol class="result-list">
            {result?.singles
              .slice(0, shownSingles)
              .map((s, i) => singleRow(s, i + 1)) ?? skelRows(false)}
          </ol>
          {pending ? (
            skelMore
          ) : !moreSingles && singlesLeft > 0 ? (
            <button
              type="button"
              class="more"
              onClick={() => setMoreSingles(true)}
            >
              Show {singlesLeft} more cards
            </button>
          ) : null}
          {/* Lists in both cases, or Preact can move what follows. */}
          {pending
            ? [
                <p class="muted" key="">
                  <Lines n={2} mid={2} wide={1} />
                </p>,
              ]
            : members.map((m) => (
                <p class="muted" key={m}>
                  <CardText text={m} ids={MEMBER_CARDS} />
                </p>
              ))}
          {!result
            ? []
            : focus
                .filter(
                  (id) =>
                    !result.singles
                      .slice(0, shownSingles)
                      .some((s) => s.cards[0]?.cardId === id),
                )
                .map((id) => {
                  const rank = result.singles.findIndex(
                    (s) => s.cards[0]?.cardId === id,
                  )
                  const s = result.singles[rank]
                  const member = result.membersOnly.find(
                    (m) => m.cards[0]?.cardId === id,
                  )
                  if (!s && member)
                    return (
                      <Fragment key={id}>
                        <p class="muted">
                          Where the {shortName(id)} ranks on this spending, with{' '}
                          {withArticle(
                            membershipName(catalog, member.membership),
                          )}
                          , which it needs:
                        </p>
                        <ol class="result-list">
                          {singleRow(
                            member,
                            result.singles.filter((x) => byNet(x, member) < 0)
                              .length + 1,
                          )}
                        </ol>
                      </Fragment>
                    )
                  return s ? (
                    <Fragment key={id}>
                      <p class="muted">
                        Where the {shortName(id)} ranks on this spending:
                      </p>
                      <ol class="result-list">{singleRow(s, rank + 1)}</ol>
                    </Fragment>
                  ) : (
                    <p class="muted" key={id}>
                      {catalog.cards.find((c) => c.id === id)?.business
                        ? `${shortName(id)} is a business card: choose Business cards instead in Filters to see it.`
                        : `${shortName(id)} isn't among the cards your Filters compare.`}
                    </p>
                  )
                })}
        </section>
      ) : null}
      {adding && hasCards ? null : filters}
      {!adding && ranked ? (
        <section class="results" aria-busy={working}>
          {pending || pair ? (
            <>
              <h3>{TWO_CARDS}</h3>
              {!pending && !pairBetter && single ? (
                <p class="muted">
                  {noPairBeatsText(shortName(single.cards[0]?.cardId ?? ''))}
                </p>
              ) : null}
              <ol class="result-list">
                {result
                  ? result.pairs
                      .slice(0, pairBetter || morePairs ? shownPairs : 0)
                      .map((p, i) => pairRow(p, i + 1))
                  : skelRows(true)}
              </ol>
              {pending ? (
                skelMore
              ) : !morePairs && pairsLeft > 0 ? (
                <button
                  type="button"
                  class="more"
                  onClick={() => setMorePairs(true)}
                >
                  Show {pairsLeft} more pairs
                </button>
              ) : null}
            </>
          ) : null}
          <details class="how">
            <summary>{HOW_CALCULATED}</summary>
            <ul class="assumptions">
              {HOW_SETUPS.map((n) => (
                <li key={n}>{n}</li>
              ))}
              {notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </details>
          <p class="muted small">
            Also: <a href="/welcome-offers#big-expense">Big purchase</a> ·{' '}
            <a href="/welcome-offers">Welcome bonuses</a>
          </p>
        </section>
      ) : null}
      <p>
        <a href="/abroad">Spending abroad</a>
      </p>
    </div>
  )
}
