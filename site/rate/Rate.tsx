import { render, type ComponentChildren } from 'preact'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'preact/hooks'
import { catalog, dataVersion } from 'virtual:catalog'
import { linkTermsText } from '../../src/engine/account-terms.ts'
import type { Picks } from '../../src/engine/explore.ts'
import { localToday } from '../../src/engine/periods.ts'
import type { Spending } from '../../src/engine/renewal.ts'
import { searchCards } from '../../src/engine/setup.ts'
import {
  nothingCounted,
  TYPICAL_MONTHLY_SPEND,
  typicalSpendLines,
  type Addition,
  type ResolvedLine,
} from '../../src/engine/simulate.ts'
import {
  assumedPicksText,
  bestNote,
  breakdownText,
  cardShares,
  flatNote,
  gapText,
  lineName,
  nextText,
  pairBeats,
  reportStart,
  type BestCards,
  type Gap,
  type ReportInput,
  type ReportStart,
} from '../../src/engine/wallet-report.ts'
import {
  NOT_A_CREDIT_SCORE,
  OUT_OF_100,
  pointsText,
  scoreSentence,
  toNextRankText,
  walletScoreInput,
  type RaiseRow,
  type ScoreInput,
  type WalletScore,
} from '../../src/engine/wallet-score.ts'
import { pickName } from '../../src/engine/rule-text.ts'
import {
  capitalize,
  listed,
  lowerFirst,
  type Voice,
} from '../../src/engine/text.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import { CardArt } from '../app/CardArt.tsx'
import { CardLink, CardText, PickerLink } from '../app/CardLink.tsx'
import { CreditPicks } from '../app/CreditPicks.tsx'
import {
  cards,
  feeLabel,
  shortestName,
  shortName,
  wholeDollars,
} from '../app/format.ts'
import { prefersDark } from '../app/picture.ts'
import { QuickCards } from '../app/QuickCards.tsx'
import { ScoreBadge } from '../app/ScoreBadge.tsx'
import { loadWallet } from '../app/saved-wallet.ts'
import { SearchInput } from '../app/SearchInput.tsx'
import { TipThanks } from '../app/TipThanks.tsx'
import { myLink, offerScore, startMyLink } from '../app/my-link.ts'
import { canWorkOutScores } from '../app/score-run.ts'
import type { LinkState, LinkUpdater } from '../app/report-link.ts'
import {
  spendingAmounts,
  spendingLine,
  type SpendingAmounts,
  type SpendingRangeId,
} from '../../src/engine/spending-range.ts'
import type { CardWorthBasis } from '../../src/engine/offer-worth.ts'
import { howWorthText, WORTH_TITLE } from '../../src/engine/offer-worth-text.ts'
import { loadRange, RANGE_KEY, rangeRows } from '../app/spending-range.ts'
import { sameRows } from '../app/spending-rows.ts'
import { useToday } from '../app/today.ts'
import { track } from '../app/track.ts'
import {
  addCard,
  answerSaver,
  changedMarks,
  heldMarks,
  removeCard,
  sameMarks,
  settledMarks,
  type Marks,
  type MarksChange,
  type SaveResult,
  type Saver,
} from './answers.ts'
import { Bar } from './Bar.tsx'
import { holdTapped, keepHeld } from './hold.ts'
import { decodeReport, encodeReport, reportPart } from './link.ts'
import { OWN_WALLET, pullSynced, storageChanged } from './own-wallet.ts'
import { forLink, spendingLines, walletReportInput } from './own-report.ts'
import {
  comparisonRows,
  countedNote,
  amountText,
  perYear,
  rateHeadline,
  rateNotes,
  upToRoom,
  withCreditsPer,
  type CompareRow,
} from './picture-text.ts'
import { enteredNone } from '../../src/engine/brand-use.ts'
import {
  FEE_CHECK_TITLE,
  type FeeCheckBasis,
} from '../../src/engine/fee-check.ts'
import { FeeCheck } from './FeeCheck.tsx'
import { SaveImage } from './SaveImage.tsx'
import { WorthCheck } from './WorthCheck.tsx'
import { REPORT_FRAME } from './frame.ts'
import { runReport } from './run.ts'
import {
  DELETED,
  inMode,
  linkTitleScore,
  notMade,
  ownLink,
  pickLink,
  shareTitle,
  UNDELETED,
} from './share.ts'
import {
  loadReport,
  newLink,
  shortUrl,
  storedId,
  type Saved,
  type Written,
} from './store.ts'
import {
  ownScoreInput,
  raiseFirst,
  sharedScoreInput,
  storedShown,
  type Job,
  type Part,
  type StoredScore,
} from './steps.ts'
import type { LinkScore } from '../report-check.ts'
import {
  feeCheckPart,
  reportSource,
  savedRows,
  storedSource,
  type Row,
  type Source,
} from './source.ts'

// Whether a person's own spending goes in the link unless they untick it.
export const SHARE_SPENDING = true

const GAPS_SHOWN = 3

function readSaved() {
  const raw = (() => {
    try {
      return localStorage.getItem('earnrate:spending')
    } catch {
      return null
    }
  })()
  return { wallet: loadWallet(), rows: savedRows(raw) }
}

const TYPICAL: Spending = { lines: typicalSpendLines(catalog), typical: true }

// The person's rows as the report counts them: known lines at the amounts
// given (a link rounds them to $5); typical amounts when there are none of
// their own.
function spendingOf(rows: Row[] | null): Spending {
  const lines = spendingLines(catalog, rows)
  return lines === null
    ? TYPICAL
    : { lines, typical: false, none: enteredNone(catalog, rows ?? []) }
}

type ReportCard = ReportInput['cards'][number]

const NO_MARKS: Marks = { used: [], skipped: [] }

const withMarks = (c: ReportCard, m: Marks | undefined): ReportCard => ({
  id: c.id,
  picks: c.picks,
  ...(c.nights ? { nights: c.nights } : {}),
  ...(c.opening ? { opening: c.opening } : {}),
  ...(m && m.used.length > 0 ? { used: m.used } : {}),
  ...(m && m.skipped.length > 0 ? { skipped: m.skipped } : {}),
})

const marksOf = (input: ReportInput): Record<string, Marks> =>
  Object.fromEntries(
    input.cards.map((c) => [
      c.id,
      { used: c.used ?? [], skipped: c.skipped ?? [] },
    ]),
  )

// Credit answers change the report at once. Each tap or All / None is one
// change: the card's whole used and not-used lists. With a saver (the
// visitor's own wallet) it's saved too, and then shows what was saved: a
// refusal puts the card's answers back as they are in My wallet. When the
// wallet changes elsewhere (My wallet in another tab, or Claude), its
// answers replace the page's, except on a card whose answer is still saving.
function useAnswers(initial: ReportInput, save: Saver | null) {
  const [marks, setMarks] = useState<Record<string, Marks>>(() =>
    marksOf(initial),
  )
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(marks)
  const turns = useRef(new Map<string, number>())
  const saving = useRef(new Map<string, number>())
  const put = (cardId: string, m: Marks) => {
    latest.current = { ...latest.current, [cardId]: m }
    setMarks(latest.current)
  }
  useEffect(() => {
    const now = latest.current
    const next = Object.fromEntries(
      Object.entries(marksOf(initial)).map(([id, m]) => [
        id,
        (saving.current.get(id) ?? 0) > 0 ? (now[id] ?? m) : m,
      ]),
    )
    const same =
      Object.keys(next).length === Object.keys(now).length &&
      Object.entries(next).every(([id, m]) => {
        const was = now[id]
        return was !== undefined && sameMarks(was, m)
      })
    if (same) return
    latest.current = next
    setMarks(next)
  }, [initial])
  // A free night with a value goes from used to not used, as it's saved.
  const settled = (cardId: string, m: Marks): Marks => {
    const card = cards.get(cardId)
    const nights = initial.cards.find((c) => c.id === cardId)?.nights
    return card && nights
      ? settledMarks(
          card,
          { id: cardId, cap_usage: {}, activated: [], night_values: nights },
          m,
        )
      : m
  }
  const set = (cardId: string, change: MarksChange) => {
    const was = latest.current[cardId] ?? NO_MARKS
    const next = settled(cardId, changedMarks(was, change))
    setError(null)
    if (sameMarks(was, next)) return
    put(cardId, next)
    if (!save) return
    const turn = (turns.current.get(cardId) ?? 0) + 1
    turns.current.set(cardId, turn)
    saving.current.set(cardId, (saving.current.get(cardId) ?? 0) + 1)
    void save(cardId, next).then((result) => {
      saving.current.set(cardId, (saving.current.get(cardId) ?? 1) - 1)
      if (turns.current.get(cardId) !== turn) return
      if (!result.ok) setError(result.error)
      const held = result.wallet?.cards.find((c) => c.id === cardId)
      const card = cards.get(cardId)
      if (!held || !card) return
      const saved = heldMarks(card, held)
      const now = latest.current[cardId] ?? NO_MARKS
      if (!sameMarks(saved, now)) put(cardId, saved)
    })
  }
  return { marks, set, error }
}

const applyMarks = (
  input: ReportInput,
  marks: Record<string, Marks>,
): ReportInput => ({
  ...input,
  cards: input.cards.map((c) =>
    withMarks(
      c,
      marks[c.id] ?? { used: c.used ?? [], skipped: c.skipped ?? [] },
    ),
  ),
})

type Parts = {
  best: BestCards | null
  // The report start the best cards were worked out with, so the comparison
  // shows one result at a time.
  bestStart: ReportStart | null
  worth: CardWorthBasis | null // the card a card page asked about
  fees: Map<string, FeeCheckBasis | null>
  next: Addition | null | undefined
  gaps: Gap[] | null
  score: WalletScore | null | undefined
}

const NO_PARTS: Parts = {
  best: null,
  bestStart: null,
  worth: null,
  fees: new Map(),
  next: undefined,
  gaps: null,
  score: undefined,
}

function withPart(was: Parts, p: Part, start: ReportStart): Parts {
  switch (p.part) {
    case 'best':
      return { ...was, best: p.value, bestStart: start }
    case 'worth':
      return { ...was, worth: p.value }
    case 'fee':
      return { ...was, fees: new Map(was.fees).set(p.cardId, p.value) }
    case 'next':
      return { ...was, next: p.value }
    case 'gaps':
      return { ...was, gaps: p.value }
    case 'score':
      return { ...was, score: p.value }
    default:
      return was
  }
}

const partKey = (p: Part) => (p.part === 'fee' ? `fee:${p.cardId}` : p.part)

// Which parts the current job has sent; 'done' once it has sent them all.
type Fresh = ReadonlySet<string>

const NOTHING_FRESH: Fresh = new Set()

type Busy = (key: string) => boolean

// Each part stays exactly as the last job left it until the new job sends
// its own, which then swaps in: nothing dims, clears or moves meanwhile, and
// a job a newer change overtook is stopped and its parts dropped. Busy only
// sets aria-busy. A part no job has sent yet is undefined or null, and its
// section holds a placeholder the size of the answer.
function useParts(
  input: ReportInput,
  spending: Spending,
  today: string,
  start: ReportStart,
  voice: Voice,
  score: ScoreInput | null,
  check: string | null = null,
  worth: Job['worth'] = null,
) {
  const job = useMemo(
    () => ({ input, spending, today, voice, score, check, worth }),
    [input, spending, today, voice, score, check, worth],
  )
  const startNow = useRef(start)
  startNow.current = start
  const [state, setState] = useState<{
    job: Job | null
    parts: Parts
    fresh: Fresh
  }>({ job: null, parts: NO_PARTS, fresh: NOTHING_FRESH })
  useEffect(() => {
    const jobStart = startNow.current
    setState((was) => ({ job, parts: was.parts, fresh: NOTHING_FRESH }))
    if (job.input.cards.length === 0) return
    return runReport(catalog, job, (p) => {
      setState((was) =>
        was.job === job
          ? {
              job,
              parts: withPart(was.parts, p, jobStart),
              fresh: new Set(was.fresh).add(partKey(p)),
            }
          : was,
      )
    })
  }, [job])
  const fresh = state.job === job ? state.fresh : NOTHING_FRESH
  const busy: Busy = (key) => !fresh.has('done') && !fresh.has(key)
  return { parts: state.parts, busy }
}

// An amount keeps its sign on its own line: "−$1,716", never "−" then
// "$1,716".
const AMOUNT = /([−+-]?\$[\d,]+(?:\.\d+)?)/

function Words({ text, ids = [] }: { text: string; ids?: string[] }) {
  return (
    <>
      {text.split(AMOUNT).map((t, i) =>
        i % 2 === 1 ? (
          <span class="nowrap" key={i}>
            {t}
          </span>
        ) : (
          <CardText text={t} ids={ids} key={i} />
        ),
      )}
    </>
  )
}

// Stand-ins for text still being worked out, a line each, so the answer
// takes about the room they held.
function Lines({ n }: { n: number }) {
  return (
    <p class="rate-skel" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <span key={i}>{'\u00a0'}</span>
      ))}
    </p>
  )
}

// Your cards, the best two, and the best no-fee card with one rate, on one
// scale, each with a line on what it is.
function Comparison({
  start,
  best,
  busy,
  voice,
}: {
  start: ReportStart
  best: BestCards | null
  busy: boolean
  voice: Voice
}) {
  const [mine, , flat] = comparisonRows(start, best, shortName, voice)
  const top = best === null ? null : pairBeats(best) ? best.pair : best.single
  const rows: (CompareRow & {
    key: string
    note: string | null
    ids: string[]
  })[] = [
    ...(mine
      ? [
          {
            ...mine,
            key: 'mine',
            note: '',
            ids: start.cards.map((c) => c.cardId),
          },
        ]
      : []),
    {
      key: 'best',
      label: top?.cards.length === 1 ? 'Best one card' : 'Best two cards',
      value: top?.net ?? null,
      mine: false,
      note: best === null ? null : bestNote(catalog, start, best),
      ids: top?.cards.map((c) => c.cardId) ?? [],
    },
    ...(flat
      ? [
          {
            ...flat,
            key: 'flat',
            note: flatNote(start),
            ids: start.flat ? [start.flat.cardId] : [],
          },
        ]
      : []),
  ]
  const max = Math.max(0, ...rows.map((r) => r.value ?? 0))
  return (
    <section class="panel rate-part" aria-busy={busy}>
      <h2>Next to other cards</h2>
      <div
        class="rate-compare"
        role="list"
        data-costs={
          rows.some((r) => Math.round(r.value ?? 0) < 0) ? '' : undefined
        }
      >
        {rows.map((r) => (
          <div
            class="rate-row"
            role="listitem"
            key={r.key}
            data-cost={
              r.value !== null && Math.round(r.value) < 0 ? '' : undefined
            }
          >
            <span class="rate-label">
              <CardText text={r.label} ids={r.ids} />
            </span>
            {r.value === null ? (
              <>
                <Bar value={0} max={0} />
                <span class="rate-amount rate-skel-amount" aria-hidden="true">
                  {'\u00a0'}
                </span>
              </>
            ) : (
              <>
                <Bar value={r.value} max={max} quiet={!r.mine} />
                <span class="rate-amount">
                  <Words text={amountText(r.value)} />
                </span>
              </>
            )}
            {r.note === null ? (
              <div class="rate-note">
                <Lines n={3} />
              </div>
            ) : r.note === '' ? null : (
              <p class="rate-note muted small">
                <CardText text={r.note} ids={r.ids} />
              </p>
            )}
          </div>
        ))}
      </div>
      {start.counted.length === 0 ? null : (
        <p class="muted small">{countedNote(voice)}</p>
      )}
    </section>
  )
}

// Each card in the report: a card with a fee as its fee section, next to
// a no-fee card or the other cards, and one without as what it earns. A
// report someone shared shows each section next to the no-fee card only.
function FeeCards({
  start,
  fees,
  busy,
  voice,
  check,
  range,
}: {
  start: ReportStart
  fees: Map<string, FeeCheckBasis | null>
  busy: Busy
  voice: Voice
  check: string | null
  range: string | null
}) {
  const shares = useMemo(() => cardShares(catalog, start), [start])
  const withFee = shares.filter(
    (s) => (cards.get(s.cardId)?.annual_fee ?? 0) > 0,
  )
  // A card page's "Your cards" link for a card held: once its section is
  // ready, it's brought into view.
  const ready = check !== null && Boolean(fees.get(check))
  const shown = useRef(false)
  useEffect(() => {
    if (!ready || shown.current) return
    shown.current = true
    document
      .querySelector(`[data-fee-card="${check}"]`)
      ?.scrollIntoView({ block: 'start' })
  }, [ready, check])
  if (withFee.length === 0) return null
  const noFee = shares.filter((s) => !withFee.includes(s))
  return (
    <section
      class="panel rate-part"
      aria-busy={withFee.some((s) => busy(`fee:${s.cardId}`))}
    >
      <h2>
        {shares.length === 1
          ? 'Card with an annual fee'
          : 'What each card adds'}
      </h2>
      <ul class="rate-fees">
        {withFee.map((s) => {
          const id = s.cardId
          const basis = fees.get(id)
          return (
            <li key={id} aria-busy={busy(`fee:${id}`)} data-fee-card={id}>
              <FeeHead id={id} />
              {basis ? (
                <FeeCheck
                  basis={basis}
                  fixed={voice === 'neutral'}
                  range={range}
                />
              ) : basis === undefined ? (
                <Lines n={4} />
              ) : null}
            </li>
          )
        })}
        {noFee.map((s) => (
          <li class="rate-fee-plain" key={s.cardId}>
            <CardArt id={s.cardId} width={40} />
            <span class="card-tap">
              <strong>
                <CardLink id={s.cardId} />
              </strong>
              <span class="muted small rate-fee-label">No annual fee</span>
            </span>
            <span class="rate-fee-amount">
              <span class="muted small">Earns </span>
              <Words text={wholeDollars(s.net)} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function FeeHead({ id }: { id: string }) {
  return (
    <div class="rate-fee-head">
      <CardArt id={id} width={40} />
      <span class="card-tap">
        <strong>
          <CardLink id={id} />
        </strong>
        <span class="muted small rate-fee-label">{feeLabel(id)}</span>
      </span>
    </div>
  )
}

// A card not among the visitor's, from a card page's "Your cards" link:
// what it would add to them, first.
function CheckCard({
  id,
  worth,
  basis,
  range,
  busy,
}: {
  id: string
  worth: CardWorthBasis | null
  basis: FeeCheckBasis | null | undefined // one closed to applicants
  range: string | null
  busy: boolean
}) {
  const answer = worth?.cardId === id ? worth : null
  return (
    <section class="panel rate-part rate-check" aria-busy={busy}>
      <h2>{basis ? FEE_CHECK_TITLE : WORTH_TITLE}</h2>
      <FeeHead id={id} />
      {answer ? (
        <WorthCheck basis={answer} key={id} />
      ) : basis ? (
        <FeeCheck basis={basis} range={range} />
      ) : basis === undefined ? (
        <Lines n={4} />
      ) : (
        <p>It has no annual fee to weigh.</p>
      )}
    </section>
  )
}

function Next({
  next,
  skipped,
  busy,
  after,
}: {
  next: Addition | null | undefined
  skipped: string[]
  busy: boolean
  after?: ComponentChildren
}) {
  return (
    <section class="panel rate-part" aria-busy={busy}>
      <h2>A card to add</h2>
      {next === undefined ? (
        <>
          <Lines n={3} />
          <Lines n={1} />
        </>
      ) : (
        <>
          <p>
            <Words text={nextText(catalog, next, skipped)} />
          </p>
          {next ? (
            <p>
              <a href={`/cards/${next.cardId}`}>
                See the {shortName(next.cardId)}
              </a>
            </p>
          ) : null}
          {after}
        </>
      )}
    </section>
  )
}

// The gap's sentence without the travel site its best card needs, which
// goes on a line of its own.
function withoutReminder(g: Gap): Gap {
  const { bestReminder: _, ...rest } = g
  return rest
}

function Gaps({
  gaps,
  busy,
  voice,
}: {
  gaps: Gap[] | null
  busy: boolean
  voice: Voice
}) {
  const [all, setAll] = useState(false)
  return (
    <section class="panel rate-part" aria-busy={busy}>
      <h2>Where another card earns more</h2>
      {gaps === null ? (
        <>
          <ul class="rate-gaps" aria-hidden="true">
            {Array.from({ length: GAPS_SHOWN }, (_, i) => (
              <li key={i}>
                <span class="rate-skel-art" />
                <Lines n={4} />
              </li>
            ))}
          </ul>
          <Lines n={1} />
        </>
      ) : gaps.length === 0 ? (
        <p>
          On every line of this spending, {voice === 'you' ? 'your' : 'these'}{' '}
          cards earn close to the best card earnrate knows for it.
        </p>
      ) : (
        <>
          <ul class="rate-gaps">
            {(all ? gaps : gaps.slice(0, GAPS_SHOWN)).map((g) => (
              <li key={g.label}>
                <CardArt id={g.bestCardId} width={32} />
                <span class="card-tap">
                  <Words
                    text={gapText(catalog, withoutReminder(g), voice)}
                    ids={[g.bestCardId]}
                  />
                  {g.bestReminder === undefined ? null : (
                    <span data-tone="site">{g.bestReminder}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {gaps.length > GAPS_SHOWN ? (
            <button type="button" class="link" onClick={() => setAll(!all)}>
              {all ? 'Show fewer' : `Show all ${String(gaps.length)}`}
            </button>
          ) : null}
        </>
      )}
    </section>
  )
}

// "On typical U.S. spending, about $1,990 a month."
const basisText = (start: ReportStart, voice: Voice = 'you') =>
  start.typical
    ? `On typical U.S. spending, about ${wholeDollars(start.monthly)} a month.`
    : voice === 'you'
      ? `On your spending, ${wholeDollars(start.monthly)} a month.`
      : `On spending of ${wholeDollars(start.monthly)} a month.`

// Moves to the Credits panel, for the raise row that asks for them.
function toCredits() {
  const title = document.getElementById('rate-credits-title')
  if (!title) return
  title.tabIndex = -1
  title.scrollIntoView({ block: 'start' })
  title.focus({ preventScroll: true })
}

function RaiseRows({ rows }: { rows: RaiseRow[] }) {
  if (rows.length === 0) return null
  return (
    <>
      <h2 class="rate-score-raise-title">Raise your score</h2>
      <ul class="rate-raise">
        {raiseFirst(rows).map((r) => (
          <li key={r.kind === 'todo' ? r.id : r.kind}>
            <span class="rate-raise-what">
              {r.kind === 'credits' ? (
                <button type="button" class="link" onClick={toCredits}>
                  {r.title} ↓
                </button>
              ) : (
                r.title
              )}
              {r.kind === 'card' ? (
                <a class="small" href={`/cards/${r.cardId}`}>
                  {shortName(r.cardId)}
                </a>
              ) : null}
            </span>
            {r.kind === 'credits' || r.points === 0 ? null : (
              <span class="tag rate-raise-points">{pointsText(r.points)}</span>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

// The score leads the report, with any credit not yet answered counted as
// not used: the badge and the number, then, on your own report, the
// sentence behind it and the ways to raise it, answering credits first. A
// shared report shows the badge and the number, then asks the visitor to
// rate their own, since the rest talks to the wallet's owner.
function Score({
  score,
  busy,
  voice,
  after,
}: {
  score: WalletScore | StoredScore | null | undefined
  busy: boolean
  voice: Voice
  after?: ComponentChildren
}) {
  const shown = score !== null && score !== undefined
  useEffect(() => {
    if (shown) track('score-shown')
  }, [shown])
  if (score === null) return null
  if (score === undefined)
    return (
      <section class="panel rate-score" aria-busy="true">
        <div class="rate-score-head" aria-hidden="true">
          <span class="rate-score-skel-badge" />
          <Lines n={2} />
        </div>
        {voice === 'you' ? (
          <>
            <div class="rate-score-skel-sentence">
              <Lines n={4} />
            </div>
            <div class="rate-score-skel-title">
              <Lines n={1} />
            </div>
            <div class="rate-score-skel-row">
              <Lines n={2} />
            </div>
          </>
        ) : null}
        <div class="small rate-score-skel-note">
          <Lines n={2} />
        </div>
        {voice === 'you' ? null : (
          <div class="rate-score-skel-invite">
            <Lines n={1} />
            <span class="rate-score-skel-button" aria-hidden="true" />
          </div>
        )}
      </section>
    )
  const toNext = toNextRankText(score)
  return (
    <section
      class="panel rate-score"
      aria-busy={busy}
      aria-labelledby="rate-score-title"
    >
      <h2 id="rate-score-title" class="visually-hidden">
        {voice === 'you' ? 'Your score' : "This wallet's score"}
      </h2>
      <div class="rate-score-head">
        <ScoreBadge rank={score.rank} />
        <div class="rate-score-figures">
          <p class="rate-score-number">
            <strong>{score.score}</strong>{' '}
            <span class="muted">{OUT_OF_100}</span>
          </p>
          {toNext === null ? null : (
            <span class="tag rate-score-next">{toNext}</span>
          )}
        </div>
      </div>
      {voice === 'you' && 'raise' in score ? (
        <>
          <p class="rate-score-sentence">
            <Words text={scoreSentence(score)} />
          </p>
          <RaiseRows rows={score.raise} />
        </>
      ) : null}
      <p class="muted small rate-score-note">{NOT_A_CREDIT_SCORE}</p>
      {after}
    </section>
  )
}

// Under a shared report's score: the visitor's turn, on a fresh /rate.
function ScoreInvite({ score }: { score: number }) {
  return (
    <div class="rate-score-invite">
      <p>Can your cards beat {score}?</p>
      <div class="row-buttons">
        <a class="row-link primary" href="/rate">
          See my score
        </a>
      </div>
    </div>
  )
}

// The longer line under the figure keeps its room whichever one shows,
// and the line on unanswered credits keeps its room once they're all
// answered, so answering a credit never moves the page under the tap.
const NONE_COUNTED = { counted: [] }
const ONE_COUNTED = { counted: [null] }

// The report itself: the same for your own cards and a shared link. The
// figure, the cards it's for and what makes it up, then a panel each for the
// credits, the comparison, sharing and the slower parts. What it assumes
// goes in the page's own "How this is worked out" section.
function Report({
  start,
  parts,
  busy,
  share,
  closing,
  editors,
  answers,
  voice,
  thanks,
  nothing = null,
  check = null,
  ranged = null,
  skipped = [],
  scoreAfter,
  stored = null,
  today,
}: {
  start: ReportStart
  today: string
  parts: Parts
  busy: Busy
  scoreAfter?: ComponentChildren
  // A short link's stored score, shown in place of the one worked out.
  stored?: StoredScore | null
  share: ComponentChildren
  closing?: ComponentChildren
  editors: ComponentChildren
  answers: ComponentChildren
  voice: Voice
  // Under the card to add: only the visitor's own report passes it.
  thanks?: ComponentChildren
  // Why there's nothing to rate: the only spending is a kind no card is
  // ranked on, like rent.
  nothing?: string | null
  // A card a card page's "Your cards" link asked about (`#fee=<id>`).
  check?: string | null
  // The monthly amount tapped in Next card, when the report is on it.
  ranged?: SpendingAmounts | null
  // Banks the visitor chose to skip, on their own report only.
  skipped?: string[]
}) {
  const { best, bestStart, worth, fees, next, gaps } = parts
  const range = ranged === null ? null : spendingLine(ranged)
  const assumes = useMemo(
    () => document.querySelector('[data-rate-assumes]'),
    [],
  )
  const choices = start.creditChoices.length > 0
  const headline = rateHeadline(start, voice)
  const settled = parts.score !== undefined && !busy('score')
  useLayoutEffect(() => keepHeld(settled))
  if (nothing)
    return (
      <div class="rate-report">
        <p class="callout">{nothing}</p>
        {editors}
      </div>
    )
  return (
    <div class="rate-report" aria-live="polite">
      <Score
        score={stored ?? parts.score}
        busy={busy('score')}
        voice={voice}
        after={scoreAfter}
      />
      <p class="rate-figure">
        <Words text={headline.figure} />
        <span class="rate-per">
          <span>{headline.per}</span>
          {choices ? (
            <>
              <span class="rate-per-room" aria-hidden="true">
                {perYear(NONE_COUNTED, voice)}
              </span>
              <span class="rate-per-room" aria-hidden="true">
                {perYear(ONE_COUNTED, voice)}
              </span>
              <span class="rate-per-room" aria-hidden="true">
                {withCreditsPer(voice, true)}
              </span>
            </>
          ) : null}
        </span>
      </p>
      {choices ? (
        <p class="rate-up-to">
          {headline.upTo !== null ? (
            <span>
              <Words text={headline.upTo} />
            </span>
          ) : (
            <span aria-hidden="true">{' '}</span>
          )}
          <span class="rate-per-room" aria-hidden="true">
            {upToRoom(voice)}
          </span>
        </p>
      ) : null}
      <ul class="rate-cards" aria-label="The cards rated">
        {start.cards.map((c) => (
          <li class="card-tap" key={c.cardId}>
            <CardArt id={c.cardId} width={28} />
            <CardLink id={c.cardId} name={shortestName(c.cardId)} />
          </li>
        ))}
      </ul>
      {headline.kind === 'rewards' ? null : (
        <p class="rate-lead">
          <Words text={breakdownText(catalog, start, voice)} />
        </p>
      )}
      {editors ?? <p class="muted rate-basis">{basisText(start, voice)}</p>}
      <div class="rate-blocks">
        {check === null ||
        start.cards.some((c) => c.cardId === check) ? null : (
          <CheckCard
            id={check}
            worth={worth}
            basis={fees.get(check)}
            range={range}
            busy={busy('worth') && busy(`fee:${check}`)}
          />
        )}
        {answers}
        <Comparison
          start={bestStart ?? start}
          best={best}
          busy={busy('best')}
          voice={voice}
        />
        {share}
        <FeeCards
          start={start}
          fees={fees}
          busy={busy}
          voice={voice}
          check={check}
          range={range}
        />
        <Next
          next={next}
          skipped={skipped}
          busy={busy('next')}
          after={thanks}
        />
        <Gaps gaps={gaps} busy={busy('gaps')} voice={voice} />
        {closing}
      </div>
      <Into el={assumes}>
        <ul class="assumptions">
          {rateNotes(catalog, start, dataVersion, voice, today).map((n, i) => (
            <li key={n}>
              <Words
                text={
                  // The first says where the spending comes from.
                  i === 0 && ranged !== null
                    ? (howWorthText(ranged, { kind: 'cards' })[0] ?? n)
                    : n
                }
              />
            </li>
          ))}
          {/* The holder's typical-spending note already lists them. */}
          {start.lines.length > 0 && !(start.typical && voice === 'you') ? (
            <li>
              Spending used, a month:{' '}
              {start.lines
                .map(
                  (l) =>
                    `${lineName(catalog, l.label)} ${wholeDollars(l.monthly)}`,
                )
                .join(', ')}
              .
            </li>
          ) : null}
        </ul>
      </Into>
    </div>
  )
}

function SpendingEditor({
  rows,
  setRows,
  basis,
}: {
  rows: Row[]
  setRows: (rows: Row[]) => void
  basis: string
}) {
  const [adding, setAdding] = useState('')
  return (
    <details class="filters spend-edit">
      <summary>
        <span class="basis">{basis}</span> Change it
      </summary>
      <div class="panel">
        <p class="muted small">
          Roughly what you spend each month. Changes here stay on this page;
          Next card keeps its own amounts.
        </p>
        <ul class="spend">
          {rows.map((r, i) => (
            <li key={r.what}>
              <span>{r.what}</span>
              <span class="dollar">
                $
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="5"
                  aria-label={`${r.what}, dollars a month`}
                  value={r.monthly}
                  onInput={(e) =>
                    setRows(
                      rows.map((x, j) =>
                        j === i
                          ? {
                              ...x,
                              monthly: Math.max(
                                0,
                                Number(e.currentTarget.value) || 0,
                              ),
                            }
                          : x,
                      ),
                    )
                  }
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
            const what = adding.trim()
            if (what === '' || rows.some((r) => r.what === what)) return
            setRows([...rows, { what, monthly: 100 }])
            setAdding('')
          }}
        >
          <input
            type="text"
            aria-label="Add a store or category"
            placeholder="Add a store or category"
            autocomplete="off"
            value={adding}
            onInput={(e) => setAdding(e.currentTarget.value)}
          />
          <button type="submit">Add</button>
        </form>
      </div>
    </details>
  )
}

// Radio buttons for a choice that takes one pick, boxes for one that takes
// more: a long pick wraps, which a select can't do on a phone. Unpicked, the
// report uses the best picks for the spending.
function PicksEditor({
  start,
  picks,
  setPicks,
}: {
  start: ReportStart
  picks: Record<string, Picks>
  setPicks: (p: Record<string, Picks>) => void
}) {
  const withChoices = start.cards.filter(
    (c) => (cards.get(c.cardId)?.choices.length ?? 0) > 0,
  )
  if (withChoices.length === 0) return null
  const assumed = assumedPicksText(catalog, start)
  return (
    <details class="filters">
      <summary>Category picks</summary>
      <div class="panel rate-picks">
        {assumed === '' ? null : <p class="muted small">{assumed}</p>}
        {withChoices.map((c) => {
          const card = cards.get(c.cardId)
          if (!card) return null
          return card.choices.map((choice) => {
            const chosen = c.picks[choice.id] ?? []
            const set = (next: string[]) =>
              setPicks({
                ...picks,
                [c.cardId]: { ...c.picks, [choice.id]: next },
              })
            const name = (o: string) =>
              capitalize(pickName(catalog, card, choice.id, o))
            return choice.pick === 1 ? (
              <fieldset class="field" key={`${c.cardId}/${choice.id}`}>
                <legend>{shortName(c.cardId)}</legend>
                {Object.keys(choice.options).map((o) => (
                  <label class="check" key={o}>
                    <input
                      type="radio"
                      name={`${c.cardId}/${choice.id}`}
                      checked={chosen[0] === o}
                      onChange={() => set([o])}
                    />
                    {name(o)}
                  </label>
                ))}
              </fieldset>
            ) : (
              <fieldset class="field" key={`${c.cardId}/${choice.id}`}>
                <legend>
                  {shortName(c.cardId)}, {String(choice.pick)} picks
                </legend>
                {Object.keys(choice.options).map((o) => (
                  <label class="check" key={o}>
                    <input
                      type="checkbox"
                      checked={chosen.includes(o)}
                      disabled={
                        !chosen.includes(o) && chosen.length >= choice.pick
                      }
                      onChange={(e) =>
                        set(
                          e.currentTarget.checked
                            ? [...chosen, o]
                            : chosen.filter((x) => x !== o),
                        )
                      }
                    />
                    {name(o)}
                  </label>
                ))}
              </fieldset>
            )
          })
        })}
      </div>
    </details>
  )
}

// What a link holds, in a line: "The link holds your cards, picks, credits
// used, earnrate score and spending (rounded to $5)." The score goes with
// a link the page makes (app/my-link.ts) only when it has one to send.
function holds(
  input: ReportInput,
  lines: ResolvedLine[] | null,
  scored: boolean,
): string {
  const parts = [
    input.cards.length === 1 ? 'your card' : 'your cards',
    ...(input.cards.some((c) => Object.keys(c.picks).length > 0)
      ? ['picks']
      : []),
    ...(input.memberships.length > 0 ? ['memberships'] : []),
    ...(Object.keys(input.valuations).length > 0 ? ['point values'] : []),
    // Named for any card with credits, answered or not, so the line stays
    // put while they're tapped.
    ...(input.cards.some((c) => {
      const card = cards.get(c.id)
      return (card?.credits.length ?? 0) + (card?.free_nights.length ?? 0) > 0
    })
      ? ['credits used']
      : []),
    ...(scored ? ['earnrate score'] : []),
    ...(lines === null ? [] : ['spending (rounded to $5)']),
  ]
  return `The link holds ${listed(parts)}.`
}

function useLinkState(mine: LinkUpdater | null): LinkState | null {
  const [state, setState] = useState(() => mine?.state() ?? null)
  useEffect(() => {
    if (!mine) return
    setState(mine.state())
    return mine.subscribe(setState)
  }, [mine])
  return state
}

// Renders into an element outside the app, as a portal would: the
// assumptions and the delete control sit in the page's own "How this is
// worked out" section.
function Into({
  el,
  children,
}: {
  el: Element | null
  children: ComponentChildren
}) {
  useEffect(() => {
    if (el) render(<>{children}</>, el)
  })
  useEffect(
    () => () => {
      if (el) render(null, el)
    },
    [el],
  )
  return null
}

// Whether the page is dark now, following a change while it's open.
function useDark() {
  const [dark, setDark] = useState(prefersDark)
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const change = () => setDark(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  return dark
}

// Copy link and Share name a short link on the page, so its address is
// ready inside the tap; the report is saved just after. Your wallet has one
// link, which this browser keeps and updates when the wallet changes
// (app/my-link.ts). A link that couldn't be made is forgotten, so the next
// tap names a new one. Made while the page is dark, it ends in ?dark.
function ShareBox({
  input,
  spending,
  ownSpending,
  include,
  setInclude,
  score,
  cardIds,
  scored,
  mine,
  edited,
  ranged,
}: {
  input: ReportInput
  spending: Spending
  ownSpending: boolean
  include: boolean
  setInclude: (on: boolean) => void
  // The score for Save as image: undefined while it's worked out, null
  // where there's none, which leaves the button out.
  score: WalletScore | null | undefined
  cardIds: readonly string[]
  // Whether the link gets a score: workers to work it out, and a score.
  scored: boolean
  mine: LinkUpdater
  edited: boolean
  // On a monthly amount tapped in Next card, which never goes in a link: its
  // report and score are on typical spending.
  ranged: boolean
}) {
  const [, redraw] = useState(0)
  const [note, setNote] = useState<string | null>(null)
  const [deleted, setDeleted] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [shown, setShown] = useState<string | null>(null)
  const slot = useMemo(() => document.querySelector('[data-rate-delete]'), [])
  const linkState = useLinkState(mine)
  const own = linkState?.link ?? null
  const pageReport = encodeReport(catalog, {
    input: forLink(catalog, input, localToday()),
    lines: spending.typical ? null : spending.lines,
  }).slice(2)
  const report = mine.report(include) ?? pageReport
  const linked = decodeReport(catalog, `w=${report}`)
  const held = linked.ok
    ? holds(linked.link.input, linked.link.lines, scored)
    : holds(input, spending.typical ? null : spending.lines, scored)
  const terms = linkTermsText(
    catalog,
    (linked.ok ? linked.link.input : input).cards.map((c) => c.id),
    localToday(),
  )
  const have: Saved | null = own
  const dark = useDark()
  const boxed =
    have === null ? null : inMode(shortUrl(location.origin, have.id), dark)
  const canShare = typeof navigator.share === 'function'
  const copyText = copied ? 'Copied' : 'Copy link'

  const flash = () => {
    track('report-made')
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const failed = (text: string) => {
    setCopied(false)
    setShown(null)
    setNote(text)
    redraw((n) => n + 1)
  }

  // The link for this tap, its report on the way: a new one if it can't be
  // made says so, and the next tap tries again under a new name.
  const target = (): string => {
    setNote(null)
    setShown(null)
    setDeleted(null)
    mine.flush()
    const t = pickLink(location.origin, have, newLink)
    if (t.fresh) {
      redraw((n) => n + 1)
      void mine.make(t.fresh, include).then((result: Written) => {
        if (result !== 'ok') failed(notMade(result))
      })
    }
    return inMode(t.url, prefersDark())
  }

  // Both run inside the tap: Safari allows the clipboard and the share
  // sheet only there, so nothing is awaited first.
  const copy = () => {
    const url = target()
    const clipboard = navigator.clipboard as Clipboard | undefined
    const write = clipboard
      ? clipboard.writeText(url)
      : Promise.reject(new Error())
    write.then(flash, () => setShown(url))
  }

  const share = () => {
    const title = shareTitle(
      linkTitleScore(score, edited || ranged, own?.scored ?? null),
    )
    const url = target()
    navigator.share({ title, url }).then(
      () => track('report-made'),
      () => undefined,
    )
  }

  const remove = () => {
    if (!have) return
    void mine.remove().then((ok) => {
      if (ok) {
        setShown(null)
        setNote(null)
      }
      setDeleted(ok ? DELETED : UNDELETED)
      redraw((n) => n + 1)
    })
  }

  return (
    <section class="panel rate-share" aria-labelledby="rate-share-title">
      <h2 id="rate-share-title">Share this report</h2>
      {boxed === null ? (
        <p class="small">
          Your link stays the same, and updates when your wallet changes.
        </p>
      ) : (
        <input
          class="rate-url"
          type="text"
          readOnly
          aria-label="Your link"
          value={boxed}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      <div class="row-buttons">
        {canShare ? (
          <button type="button" class="primary" onClick={share}>
            Share
          </button>
        ) : (
          <button type="button" class="primary" onClick={copy}>
            {copyText}
          </button>
        )}
        {score === null ? null : <SaveImage score={score} cardIds={cardIds} />}
        {canShare ? (
          <button type="button" data-beside-share onClick={copy}>
            {copyText}
          </button>
        ) : null}
      </div>
      {have !== null && edited ? (
        <p class="small">Changes made only on this page aren’t in your link.</p>
      ) : null}
      {ranged ? <p class="small">Your link uses typical spending.</p> : null}
      {terms === null ? null : (
        <p class="small">Your link {lowerFirst(terms)}</p>
      )}
      {linkState?.trouble ? <p class="small">{linkState.trouble}</p> : null}
      {shown === null || shown === boxed ? null : (
        <input
          class="rate-url"
          type="text"
          readOnly
          aria-label="The link"
          value={shown}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      {note === null ? null : <p class="small">{note}</p>}
      <p class="muted small rate-holds">{held}</p>
      {ownSpending ? (
        <label class="check small">
          <input
            type="checkbox"
            checked={include}
            onChange={(e) => setInclude(e.currentTarget.checked)}
          />
          Put my monthly spending in the link. Without it, this report uses
          typical spending.
        </label>
      ) : null}
      <Into el={slot}>
        {have === null ? null : (
          <p class="small">
            <button type="button" class="link" onClick={remove}>
              Delete my link
            </button>
          </p>
        )}
        {deleted === null ? null : <p class="small">{deleted}</p>}
      </Into>
    </section>
  )
}

// Each card's credits, to tap as used or not.
function Answers({
  start,
  answers,
}: {
  start: ReportStart
  answers: ReturnType<typeof useAnswers>
}) {
  if (start.creditChoices.length === 0) return null
  return (
    <section
      class="panel rate-credits"
      aria-labelledby="rate-credits-title"
      onClickCapture={(e) => {
        const tapped = (e.target as Element).closest('button')
        if (tapped) holdTapped(tapped)
      }}
    >
      <h2 id="rate-credits-title">Credits</h2>
      <p class="muted small rate-hint">
        Tap the ones you use. Count a credit only if you'd spend there anyway.
      </p>
      <CreditPicks cards={start.creditChoices} onSet={answers.set} />
      {answers.error === null ? null : (
        <p class="callout small">{answers.error}</p>
      )}
    </section>
  )
}

// Amounts typed here belong to this page only, so they're kept in its own
// step of the tab's history: Back from a card's page brings them back, and
// only while the amounts they were typed over are the same.
type Typed = { rows: string; over: string }

const typedHere = () =>
  (history.state as { typedSpending?: Typed } | null)?.typedSpending

function typedOver(first: Row[]): Row[] {
  const typed = typedHere()
  return typed?.over === JSON.stringify(first)
    ? (savedRows(typed.rows) ?? first)
    : first
}

function keepTyped(rows: Row[], first: Row[]) {
  const typedSpending: Typed = {
    rows: JSON.stringify(rows),
    over: JSON.stringify(first),
  }
  history.replaceState({ ...history.state, typedSpending }, '')
}

// The visitor's own wallet. Credit answers save to it; picks and amounts
// changed here stay on the page. Amounts saved from Best setups in another
// tab replace the page's.
function Rated({
  initial,
  scoreBase,
  rows: savedRows,
  range,
  wallet,
  save,
  mine,
  check,
}: {
  initial: ReportInput
  scoreBase: ScoreInput
  rows: Row[] | null
  range: SpendingRangeId | null // tapped in Next card, with no rows saved
  wallet: Wallet // as saved
  save: Saver | null
  mine: LinkUpdater
  check: string | null
}) {
  const today = useToday()
  const rowsFrom = (saved: Row[] | null) =>
    saved ??
    (range === null
      ? TYPICAL_MONTHLY_SPEND.map((t) => ({ ...t }))
      : rangeRows(range))
  const [firstRows, setFirstRows] = useState<Row[]>(() => rowsFrom(savedRows))
  const [rows, setTyped] = useState<Row[]>(() => typedOver(firstRows))
  const setRows = (next: Row[]) => {
    keepTyped(next, firstRows)
    setTyped(next)
  }
  useEffect(() => {
    const next = rowsFrom(savedRows)
    if (sameRows(next, firstRows)) return
    setFirstRows(next)
    setTyped(next)
  }, [savedRows, range])
  const [picks, setPicks] = useState<Record<string, Picks>>({})
  const [included, setIncluded] = useState(SHARE_SPENDING)
  useLinkState(mine)
  const { link } = mine.state()
  // With no amounts of their own saved, a link never holds any, so its choice
  // says nothing about amounts changed here.
  const include = link !== null && savedRows !== null ? link.spending : included
  const setInclude = (on: boolean) => {
    setIncluded(on)
    mine.setSpending(on)
  }
  const answers = useAnswers(initial, save)
  // Until an amount is changed here, the range counts as Next card has it.
  const tapped = sameRows(rows, firstRows) ? range : null
  const own = useMemo(
    (): Spending =>
      tapped === null
        ? spendingOf(rows)
        : {
            lines: spendingAmounts(catalog, { range: tapped }).middle.lines,
            typical: false,
          },
    [rows, tapped],
  )
  const spending = include || tapped !== null ? own : TYPICAL
  const amounts = useMemo(
    () =>
      spendingAmounts(
        catalog,
        tapped !== null
          ? { range: tapped }
          : { lines: spending.typical ? null : spending.lines },
      ),
    [spending, tapped],
  )
  const worth = useMemo(
    () => (check === null ? null : { wallet, spending: amounts }),
    [check, wallet, amounts],
  )
  const input = useMemo(() => {
    const marked = applyMarks(initial, answers.marks)
    return {
      ...marked,
      cards: marked.cards.map((c) => ({
        ...c,
        picks: picks[c.id] ?? c.picks,
      })),
    }
  }, [initial, picks, answers.marks])
  const start = useMemo(
    () => reportStart(catalog, input, today, spending),
    [input, spending, today],
  )
  // The link carries the picks the report used, assumed ones included, so
  // whoever opens it gets the same figures.
  const linked = useMemo(
    () => ({
      ...input,
      cards: start.cards.map((c) => ({
        ...input.cards.find((x) => x.id === c.cardId),
        id: c.cardId,
        picks: c.picks,
      })),
    }),
    [input, start],
  )
  const score = useMemo(
    () => ownScoreInput(scoreBase, input, picks),
    [scoreBase, input, picks],
  )
  const { parts, busy } = useParts(
    linked,
    spending,
    today,
    start,
    'you',
    score,
    check,
    worth,
  )
  const shownScore = parts.score ?? null
  const edited =
    Object.keys(picks).length > 0 || (include && !sameRows(rows, firstRows))
  const scoreSettled = parts.score !== undefined && !busy('score')
  useEffect(() => {
    if (!scoreSettled || edited) return
    offerScore(
      { input: score, today, spending },
      shownScore === null
        ? null
        : { score: shownScore.score, rank: shownScore.rank },
    )
  }, [scoreSettled, edited, shownScore, score, today, spending])
  const cardIds = useMemo(() => start.cards.map((c) => c.cardId), [start])
  return (
    <Report
      start={start}
      today={today}
      parts={parts}
      busy={busy}
      voice="you"
      check={check}
      ranged={tapped === null ? null : amounts}
      skipped={input.skippedIssuers ?? []}
      thanks={<TipThanks gain={parts.next?.gain} per="year" />}
      nothing={
        spending.typical ? null : nothingCounted(catalog, spending.lines)
      }
      answers={<Answers start={start} answers={answers} />}
      editors={
        <>
          <SpendingEditor
            rows={rows}
            setRows={setRows}
            basis={
              amounts.kind === 'range'
                ? `${spendingLine(amounts)}.`
                : basisText(start)
            }
          />
          <PicksEditor
            start={start}
            picks={picks}
            setPicks={(p) => setPicks(p)}
          />
        </>
      }
      share={
        <ShareBox
          input={linked}
          spending={tapped === null ? spending : TYPICAL}
          ownSpending={tapped === null && !own.typical}
          ranged={tapped !== null}
          include={include}
          setInclude={setInclude}
          score={canWorkOutScores() ? parts.score : null}
          cardIds={cardIds}
          scored={canWorkOutScores() && parts.score !== null}
          mine={mine}
          edited={edited}
        />
      }
    />
  )
}

// On a shared report the credits are only shown, a line per card: which
// count as used and which don't.
function CreditLines({ start }: { start: ReportStart }) {
  if (start.creditChoices.length === 0) return null
  return (
    <section class="panel" aria-labelledby="rate-credits-title">
      <h2 id="rate-credits-title">Credits</h2>
      <ul class="rate-credit-lines">
        {start.creditChoices.map((c) => {
          // Past three names, a count: "11 credits not counted".
          const names = (answer: 'used' | 'skipped' | null) => {
            const n = c.choices
              .filter((x) => x.answer === answer)
              .map((x) => x.name)
            return n.length > 3 ? [`${String(n.length)} credits`] : n
          }
          const parts = [
            [names('used'), 'used'],
            [names('skipped'), 'not used'],
            [names(null), 'not counted'],
          ] as const
          return (
            <li key={c.cardId}>
              <strong>{shortestName(c.cardId)}</strong>:{' '}
              {parts
                .filter(([n]) => n.length > 0)
                .map(([n, said]) => `${listed(n)} ${said}`)
                .join(' · ')}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// A report someone shared, as its link has it: nothing on it changes, and
// nothing is saved.
function Shared({
  input,
  lines,
  scored = null,
}: {
  input: ReportInput
  lines: ResolvedLine[] | null
  scored?: LinkScore | null
}) {
  const today = useToday()
  const spending = useMemo(
    (): Spending => (lines === null ? TYPICAL : { lines, typical: false }),
    [lines],
  )
  const start = useMemo(
    () => reportStart(catalog, input, today, spending, 'neutral'),
    [input, spending, today],
  )
  const score = useMemo(
    () => (scored !== null ? null : sharedScoreInput(catalog, input)),
    [input, scored],
  )
  const stored = useMemo(
    () => (scored === null ? null : storedShown(scored)),
    [scored],
  )
  const { parts, busy } = useParts(
    input,
    spending,
    today,
    start,
    'neutral',
    score,
  )
  const invited = stored ?? parts.score
  if (lines !== null && nothingCounted(catalog, lines) !== null)
    return (
      <>
        <p class="callout">
          This report's only spending is{' '}
          {listed(lines.map((l) => lineName(catalog, l.label)))}, which earnrate
          doesn't count in a year of rewards, so there's nothing to rate.
        </p>
        <RateYourOwn />
      </>
    )
  return (
    <Report
      start={start}
      today={today}
      parts={parts}
      busy={busy}
      voice="neutral"
      stored={stored}
      scoreAfter={invited ? <ScoreInvite score={invited.score} /> : null}
      share={null}
      closing={
        <section class="panel rate-end">
          <p>earnrate rates any set of cards this way, with no sign-up.</p>
          <div class="row-buttons">
            <a class="row-link primary" href="/rate">
              Rate my cards
            </a>
          </div>
        </section>
      }
      editors={null}
      answers={<CreditLines start={start} />}
    />
  )
}

function RateYourOwn() {
  return (
    <section class="panel rate-own">
      <h2>Rate your own cards</h2>
      <p>
        Tap the cards you have and earnrate rates them the same way. No account,
        and your cards stay in your browser.
      </p>
      <a class="button" href="/rate">
        Rate my cards
      </a>
    </section>
  )
}

function CardFinder({
  picked,
  onAdd,
}: {
  picked: string[]
  onAdd: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const wallet: Wallet = {
    valuations: {},
    memberships: [],
    cards: picked.map((id) => ({ id, cap_usage: {}, activated: [] })),
  }
  const found =
    query.trim().length < 2
      ? []
      : searchCards(catalog, query, wallet, localToday()).cards.slice(0, 6)
  return (
    <div>
      <p class="quick-search-lead">
        Not here? Find any of the {catalog.cards.length} cards earnrate knows.
      </p>
      <SearchInput
        class="search"
        type="search"
        aria-label="Add a card"
        placeholder="Add a card, like Sapphire"
        autocomplete="off"
        value={query}
        onInput={(e) => setQuery(e.currentTarget.value)}
        onClear={() => setQuery('')}
      />
      <ul class="found">
        {found.map((c) => (
          <li key={c.id}>
            <span class="found-name card-tap">
              <CardArt id={c.id} width={32} />
              <PickerLink id={c.id} />
            </span>
            {c.held ? (
              <span class="muted">Added</span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onAdd(c.id)
                  setQuery('')
                }}
              >
                Add
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

// No saved cards yet: each card tapped in is added to My wallet, and taken
// out again if it's tapped again.
function Pick({
  wallet,
  check,
  added,
  error,
  onAdd,
  onRemove,
  onRate,
}: {
  wallet: Wallet | null
  check: string | null
  added: string[]
  error: string | null
  onAdd: (id: string) => void
  onRemove: (id: string) => void
  onRate: () => void
}) {
  const held = (wallet?.cards ?? [])
    .map((c) => c.id)
    .filter((id) => cards.has(id))
  const count = held.length
  return (
    <section class="panel first rate-pick">
      <h2>Which cards do you have?</h2>
      <p>
        Tap the cards you have, then see what they earn after fees and how that
        compares. They're saved to My wallet.
      </p>
      {check === null ? null : (
        <p class="callout small">
          Then see what the {shortName(check)} would add to them.
        </p>
      )}
      <QuickCards
        wallet={wallet}
        added={added}
        onAdd={onAdd}
        onRemove={onRemove}
      />
      <CardFinder picked={held} onAdd={onAdd} />
      {error === null ? null : <p class="callout small">{error}</p>}
      {count > 0 ? (
        <div class="quick-done">
          <span>
            {count} card{count === 1 ? '' : 's'}
          </span>
          <button type="button" class="primary" onClick={onRate}>
            Rate {count === 1 ? 'it' : 'them'}
          </button>
        </div>
      ) : null}
    </section>
  )
}

const WATCHED = [
  'earnrate:wallet',
  'earnrate:spending',
  RANGE_KEY,
  'earnrate:sync',
]

const hasCards = (w: Wallet | null) =>
  (w?.cards ?? []).some((c) => cards.has(c.id))

// The same value while its contents are the same, so a wallet read again
// unchanged doesn't start the report over.
function useSame<T>(value: T): T {
  const key = JSON.stringify(value)
  const kept = useRef({ key, value })
  if (kept.current.key !== key) kept.current = { key, value }
  return kept.current.value
}

// The visitor's own wallet: the one saved in this browser, or synced with
// Claude. With no cards yet, the cards they tap in become it. It follows
// changes made elsewhere: in another tab (storage events), when the page is
// seen again, and, with sync on, the synced wallet on load and when seen.
function Mine({
  first,
  save,
  mine,
  check,
}: {
  first: Extract<Source, { kind: 'own' | 'pick' }>
  save: Saver | null
  mine: LinkUpdater
  check: string | null
}) {
  const [wallet, setWallet] = useState<Wallet | null>(() => OWN_WALLET.read())
  const [rows, setRows] = useState<Row[] | null>(first.rows)
  const [range, setRange] = useState(loadRange)
  const [fromPicker] = useState(first.kind === 'pick')
  const [picking, setPicking] = useState(first.kind === 'pick')
  const [added, setAdded] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const reread = () => {
      setWallet(OWN_WALLET.read())
      setRows(readSaved().rows)
      setRange(loadRange())
    }
    const pull = () => {
      void pullSynced().then((w) => {
        if (w) setWallet(w)
      })
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && !WATCHED.includes(e.key)) return
      storageChanged()
      reread()
      if (e.key === 'earnrate:sync') pull()
    }
    const onSeen = () => {
      if (document.visibilityState !== 'visible') return
      reread()
      pull()
    }
    pull()
    addEventListener('storage', onStorage)
    document.addEventListener('visibilitychange', onSeen)
    return () => {
      removeEventListener('storage', onStorage)
      document.removeEventListener('visibilitychange', onSeen)
    }
  }, [])

  const change = (run: Promise<SaveResult>) => {
    setError(null)
    void run.then((result) => {
      setWallet(result.wallet)
      if (!result.ok) setError(result.error)
    })
  }
  const saveAnswer: Saver | null = save
    ? async (cardId, marks) => {
        const result = await save(cardId, marks)
        setWallet(result.wallet)
        return result
      }
    : null

  const today = useToday()
  const input = useSame(
    wallet === null ? null : walletReportInput(catalog, wallet, today),
  )
  const scoreBase = useSame(
    wallet === null ? null : walletScoreInput(catalog, wallet, today),
  )
  const steadyRows = useSame(rows)
  const steadyWallet = useSame(wallet)

  if (
    picking ||
    !input ||
    !scoreBase ||
    !steadyWallet ||
    input.cards.length === 0 ||
    !hasCards(wallet)
  )
    return (
      <Pick
        wallet={wallet}
        check={check}
        added={added}
        error={error}
        onAdd={(id) => {
          setAdded((a) => (a.includes(id) ? a : [...a, id]))
          if (!wallet?.cards.some((c) => c.id === id))
            change(addCard(OWN_WALLET, id))
        }}
        onRemove={(id) => change(removeCard(OWN_WALLET, id))}
        onRate={() => {
          setPicking(false)
          requestAnimationFrame(() => scrollTo({ top: 0 }))
        }}
      />
    )
  return (
    <>
      {fromPicker ? (
        <>
          <p class="rate-change">
            <button type="button" class="link" onClick={() => setPicking(true)}>
              Change cards
            </button>
          </p>
          <p class="lede">
            Saved to <a href="/#wallet">My wallet</a>. Credits you mark here
            save there too.
          </p>
        </>
      ) : (
        <p class="lede">
          Your saved cards. Credits you mark here save to My wallet.
        </p>
      )}
      <Rated
        initial={input}
        scoreBase={scoreBase}
        rows={steadyRows}
        range={steadyRows === null ? range : null}
        wallet={steadyWallet}
        save={saveAnswer}
        mine={mine}
        check={check}
      />
    </>
  )
}

const SHARED_TITLE = 'A shared wallet · earnrate'

export function Rate() {
  // A short link (/r/<id>) is read from earnrate.dev by its id; anything
  // else from the address, then this browser's saved wallet.
  const [stored] = useState(() => storedId(location.pathname))
  const [check, setCheck] = useState(() => feeCheckPart(catalog, location.hash))
  const [source, setSource] = useState<Source>(() =>
    stored !== null
      ? { kind: 'loading' }
      : reportSource(catalog, location.hash, readSaved),
  )
  useEffect(() => {
    if (stored !== null) {
      track('report-opened')
      void loadReport(stored).then((text) => {
        setSource(storedSource(catalog, text))
      })
      return
    }
    if (reportPart(location.hash) !== null) track('report-opened')
    const onHash = () => {
      const next = reportSource(catalog, location.hash, readSaved)
      if (next.kind === 'shared' || next.kind === 'bad') track('report-opened')
      setSource(next)
      setCheck(feeCheckPart(catalog, location.hash))
      scrollTo({ top: 0 })
    }
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => {
    if (ownLink(source, myLink)) startMyLink()
  }, [source])
  const shared =
    source.kind === 'shared' ||
    source.kind === 'bad' ||
    source.kind === 'loading'
  useEffect(() => {
    if (shared) document.title = SHARED_TITLE
  }, [shared])

  if (source.kind === 'loading')
    return (
      <>
        <h1>A shared wallet</h1>
        <p class="visually-hidden">Opening the report…</p>
        <div dangerouslySetInnerHTML={{ __html: REPORT_FRAME }} />
      </>
    )
  if (source.kind === 'bad')
    return (
      <>
        <h1>A shared wallet</h1>
        <p class="callout">{source.message}</p>
        <RateYourOwn />
      </>
    )
  if (source.kind === 'shared')
    return (
      <>
        <h1>A shared wallet</h1>
        <Shared
          key={stored ?? location.hash}
          input={source.link.input}
          lines={source.link.lines}
          scored={source.scored ?? null}
        />
      </>
    )
  const mine = ownLink(source, myLink)
  return (
    <>
      <h1>earnrate score</h1>
      {mine ? (
        <Mine
          first={source}
          save={answerSaver(source, OWN_WALLET)}
          mine={mine}
          check={check}
        />
      ) : null}
    </>
  )
}
