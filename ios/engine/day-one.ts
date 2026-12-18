import {
  changedMarks,
  heldMarks,
  settledMarks,
  type MarksChange,
} from '../../src/engine/credit-marks.ts'
import {
  addMonths,
  bonusTerms,
  offerDays,
  offerDeadline,
} from '../../src/engine/bonus.ts'
import { dayOne } from '../../src/engine/day-one.ts'
import { noMinimumText, withOfferDays } from '../../src/engine/offers.ts'
import { bonusPlan } from '../../src/engine/day-one-bonus.ts'
import { inEffect } from '../../src/engine/periods.ts'
import type { Spending } from '../../src/engine/renewal.ts'
import {
  updateInWallet,
  type WalletChange,
} from '../../src/engine/wallet-change.ts'
import {
  capitalize,
  CREDIT_THIS_PERIOD,
  creditTerms,
  currencyName,
  listed,
  lowerFirst,
  money,
  nearDate,
  roundCents,
  setUpStep,
  shortDate,
  wholeDollars,
} from '../../src/engine/text.ts'
import type { Card } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { IsoDate } from '../../src/schema/common.ts'
import {
  WelcomeDollarsInput,
  WelcomePointsInput,
  type Wallet,
  type WalletCard,
} from '../../src/schema/wallet.ts'

type Tile = ReturnType<typeof dayOne>['tiles'][number]
export type DayOneAnswer = NonNullable<Tile['answer']>

export type DayOneCredit = {
  id: string
  name: string // "Resy"
  amount: string // "$50"
  term: string // "Twice a year"
  yearly: string | null // "Up to $100 a year"
  action: string // "Enroll with Amex"
  answer: DayOneAnswer | null
  state: string | null // "Enrolled", "Skipped"
  setup: string | null // "Enroll with Amex first"
  told: string
  lines: string[]
  yes: string
  no: string
  later: string
  undo: string | null
  spoken: string
}

export type DayOneState = 'held' | 'preview' | 'gone' | 'unknown'

export type DayOneScreen<L> = {
  state: DayOneState
  card: L | null
  title: string
  preview: string | null
  message: string | null
  headline: string | null
  progress: { done: number; total: number; text: string } | null
  pendingTitle: string
  pending: DayOneCredit[]
  reviewedTitle: string
  reviewed: DayOneCredit[]
  footnote: string | null
  bonus: { title: string; line: string; done: boolean } | null
  how: { title: string; lines: string[] } | null
  privacy: string | null
  add: string | null
  done: string
}

export const DAY_ONE = {
  title: 'Day one',
  previewTitle: 'Day one preview',
  preview: 'Preview only · Nothing is saved',
  gone: "That card isn't in your wallet anymore.",
  unknown: "earnrate doesn't have this card's details.",
  empty: 'Nothing to set up on this card.',
  pendingTitle: 'Set up your credits',
  reviewedTitle: 'Reviewed',
  usOnly: 'U.S. only · Tap a credit for terms and setup.',
  tap: 'Tap a credit for terms and setup.',
  how: 'How this is worked out',
  limits: 'These are limits. What you save depends on eligible purchases.',
  bonus: 'Welcome bonus',
  bonusOpen: 'Check your offer and plan spending',
  bonusSaved: 'Tracking your offer',
  icloudOn:
    'With iCloud copy on, Apple keeps a copy of your wallet. Nothing goes to earnrate.',
  icloudOff: 'Saved on this phone. Nothing goes to earnrate.',
  previewPrivacy:
    'If you add this card, iCloud can keep a copy. Nothing goes to earnrate.',
  add: 'Add to My wallet',
  done: 'Done',
  no: 'I skip this credit',
  later: 'Decide later',
  undo: 'Undo',
  previewEdit: 'Nothing is saved in a preview.',
  staleCredit: 'That credit changed. Check it again.',
  paidOut: 'This credit has paid out, so it stays counted.',
}

const TERMS: Record<Tile['period'], string> = {
  month: 'A month',
  quarter: 'A quarter',
  half_year: 'Twice a year',
  calendar_year: 'A year',
  cardmember_year: 'A cardmember year',
}

const DONE_WORD = {
  enroll: 'enrolled',
  activate: 'activated',
  'opt in': 'opted in',
} as const

function creditOf(
  tile: Tile,
  regular: number,
  issuer: string,
  preview: boolean,
): DayOneCredit {
  const setup = tile.setup ?? null
  const listedSetup = tile.listedLimit !== null
  const verb = setup?.verb ?? null
  const action =
    setup === null
      ? 'Do you use it?'
      : listedSetup && setup.with === null
        ? 'Set up'
        : capitalize(setUpStep(setup, issuer))
  const state =
    tile.answer === null
      ? null
      : tile.answer === 'skipped'
        ? 'Skipped'
        : tile.answer === 'used'
          ? 'Using it'
          : listedSetup
            ? 'Set up'
            : capitalize(DONE_WORD[verb ?? 'enroll'])
  const yes =
    setup === null
      ? 'I use this credit'
      : listedSetup
        ? "I've set it up"
        : `I've ${DONE_WORD[setup.verb]}`
  const told =
    setup === null
      ? "Say whether you use it. A credit you use counts toward your fee. This won't mark any dollars as spent."
      : `Once you ${listedSetup ? 'set it up' : setup.verb}, tell earnrate here. It counts this credit toward your fee. This won't mark any dollars as spent.`
  const term = TERMS[tile.period]
  const amount = wholeOrCents(regular)
  const lines = [
    ...(tile.where && !tile.note ? [capitalize(tile.where)] : []),
    ...(tile.periodAmount !== regular
      ? [`${money(tile.periodAmount)} ${CREDIT_THIS_PERIOD[tile.period]}.`]
      : []),
    ...(tile.minAmount
      ? [`Only on a purchase of ${money(tile.minAmount)} or more.`]
      : []),
    ...(tile.sharedBalance ? [tile.sharedBalance] : []),
    ...(tile.listedLimit ? [tile.listedLimit] : []),
    ...(tile.paidMembership
      ? [`Needs ${tile.paidMembership}, which you pay for.`]
      : []),
    ...(tile.usOnly ? ['U.S. only.'] : []),
    ...(tile.validTo
      ? [capitalize(creditTerms({ valid_to: tile.validTo }).trim())]
      : []),
    ...(tile.note ? [tile.note] : []),
  ].map(sentence)
  const yearly =
    tile.yearly === null ? null : `Up to ${wholeDollars(tile.yearly)} a year`
  return {
    id: tile.id,
    name: capitalize(tile.name),
    amount,
    term,
    yearly,
    action,
    answer: tile.answer,
    state,
    setup:
      setup === null
        ? null
        : setup.yearly === true
          ? action
          : `${action} first`,
    told,
    lines,
    yes,
    no: DAY_ONE.no,
    later: DAY_ONE.later,
    undo: !preview && tile.answer !== null ? DAY_ONE.undo : null,
    spoken: [
      capitalize(tile.name),
      `${amount} ${term.toLowerCase()}`,
      ...(setup === null ? [] : [lowerFirst(action)]),
      state === null ? 'not reviewed' : lowerFirst(state),
    ].join(', '),
  }
}

const wholeOrCents = (n: number) =>
  Number.isInteger(n) ? wholeDollars(n) : money(n)

const sentence = (t: string) => (/[.!?]$/.test(t) ? t : `${t}.`)

function howLines(tiles: Tile[], issuer: string): string[] {
  const priced = tiles.filter((t) => t.yearly !== null)
  if (priced.length === 0) return []
  const parts = priced.map(
    (t, i) =>
      `${i === 0 ? capitalize(t.name) : t.name} up to ${wholeDollars(t.yearly ?? 0)} a year`,
  )
  const setup = tiles.filter((t) => t.setup !== null).map((t) => t.name)
  return [
    `At full use: ${listed(parts)}.`,
    ...(setup.length === 0
      ? []
      : setup.length === tiles.length
        ? [`${issuer} asks you to set up each one first.`]
        : [`${issuer} asks you to set up ${listed(setup)} first.`]),
    DAY_ONE.limits,
  ]
}

const empty = <L>(
  state: DayOneState,
  card: L | null,
  message: string,
): DayOneScreen<L> => ({
  state,
  card,
  title: DAY_ONE.title,
  preview: null,
  message,
  headline: null,
  progress: null,
  pendingTitle: DAY_ONE.pendingTitle,
  pending: [],
  reviewedTitle: DAY_ONE.reviewedTitle,
  reviewed: [],
  footnote: null,
  bonus: null,
  how: null,
  privacy: null,
  add: null,
  done: DAY_ONE.done,
})

// A held card's setup, or, asked for by name, any catalog card's as a
// preview that saves nothing. Nights stay out of this flow.
export function dayOneScreen<L>(
  catalog: Catalog,
  wallet: Wallet | null,
  request: { id: string; today: string; preview?: boolean; icloud?: boolean },
  cardOf: (id: string) => L,
): DayOneScreen<L> {
  const { id, today } = request
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) return empty<L>('unknown', null, DAY_ONE.unknown)
  const preview = request.preview === true
  const held = wallet?.cards.find((c) => c.id === id)
  if (!preview && !held) return empty('gone', cardOf(id), DAY_ONE.gone)
  const result = dayOne(catalog, preview ? null : wallet, id, today)
  const issuer =
    catalog.issuers.find((i) => i.id === card.issuer)?.name ?? card.issuer
  const credits = result.tiles.map((t) =>
    creditOf(
      t,
      card.credits.find((c) => c.id === t.id)?.amount ?? t.periodAmount,
      issuer,
      preview,
    ),
  )
  const bonusCounted = result.progress.total > result.tiles.length
  const untracked =
    !bonusCounted &&
    card.welcome_offer?.spend === 0 &&
    inEffect(card.welcome_offer, today)
      ? card.welcome_offer
      : null
  const bonusDone = held?.bonus !== undefined && !preview
  const nothing = result.progress.total === 0
  return {
    state: preview ? 'preview' : 'held',
    card: cardOf(id),
    title: preview ? DAY_ONE.previewTitle : DAY_ONE.title,
    preview: preview ? DAY_ONE.preview : null,
    message: nothing ? DAY_ONE.empty : null,
    headline:
      result.yearly === null
        ? null
        : `Up to ${wholeDollars(result.yearly)} a year in credits`,
    progress: nothing
      ? null
      : {
          done: preview ? 0 : result.progress.done,
          total: result.progress.total,
          text: `${String(preview ? 0 : result.progress.done)} of ${String(result.progress.total)} reviewed`,
        },
    pendingTitle: DAY_ONE.pendingTitle,
    pending: credits.filter((c) => preview || c.answer === null),
    reviewedTitle: DAY_ONE.reviewedTitle,
    reviewed: preview ? [] : credits.filter((c) => c.answer !== null),
    footnote:
      credits.length === 0
        ? null
        : result.tiles.every((t) => t.usOnly)
          ? DAY_ONE.usOnly
          : DAY_ONE.tap,
    bonus: bonusCounted
      ? {
          title: DAY_ONE.bonus,
          line: bonusDone ? DAY_ONE.bonusSaved : DAY_ONE.bonusOpen,
          done: bonusDone,
        }
      : untracked
        ? {
            title: DAY_ONE.bonus,
            line: `${rewardText(catalog, card, untracked, untracked.varies === true)} ${noMinimum(catalog, card.id, untracked)}`,
            done: false,
          }
        : null,
    how:
      result.tiles.length === 0
        ? null
        : { title: DAY_ONE.how, lines: howLines(result.tiles, issuer) },
    privacy: preview
      ? DAY_ONE.previewPrivacy
      : request.icloud === false
        ? DAY_ONE.icloudOff
        : DAY_ONE.icloudOn,
    add: preview && !held ? DAY_ONE.add : null,
    done: DAY_ONE.done,
  }
}

export type DayOneCreditEdit = {
  id: string
  credit: string
  answer: 'use' | 'skip' | 'clear'
  // The answer the screen showed when tapped: a different saved one means
  // another screen changed it first.
  was?: DayOneAnswer | null
  preview?: boolean
}

const failed = (error: string) => ({ ok: false as const, error })

// One credit's answer, by the same marks card settings save, leaving every
// other credit, recorded use and bonus progress as they were.
export function dayOneCreditEdit(
  catalog: Catalog,
  wallet: Wallet | null,
  edit: DayOneCreditEdit,
  today: string,
): WalletChange {
  if (edit.preview === true) return failed(DAY_ONE.previewEdit)
  const card = catalog.cards.find((c) => c.id === edit.id)
  const held = wallet?.cards.find((c) => c.id === edit.id)
  if (!card || !held || !wallet) return failed(DAY_ONE.gone)
  const tile = dayOne(catalog, wallet, edit.id, today).tiles.find(
    (t) => t.id === edit.credit,
  )
  if (!tile) return failed(DAY_ONE.staleCredit)
  if (edit.was !== undefined && edit.was !== tile.answer)
    return failed(DAY_ONE.staleCredit)
  const now =
    tile.answer === null ? 'clear' : tile.answer === 'skipped' ? 'skip' : 'use'
  if (now === edit.answer) return { ok: true, wallet, fields: {}, notes: [] }
  const change: MarksChange = { [edit.answer]: [edit.credit] }
  const changed = changedMarks(heldMarks(card, held), change)
  // Undoing a skip only drops it: recorded use may answer the credit again.
  const marks =
    edit.answer === 'clear' && now === 'skip'
      ? changed
      : settledMarks(card, held, changed)
  if (edit.answer === 'clear' && marks.skipped.includes(edit.credit))
    return failed(DAY_ONE.paidOut)
  const only = (stored: string[] | undefined, settled: string[]) => [
    ...(stored ?? []).filter((c) => c !== edit.credit),
    ...(settled.includes(edit.credit) ? [edit.credit] : []),
  ]
  const enrolled = only(held.enrolled, marks.used)
  const skipped = only(held.skipped_credits, marks.skipped)
  // Marks for credits the catalog has since dropped stay as stored, unchecked.
  const known = new Set([
    ...card.credits.map((c) => c.id),
    ...card.free_nights.map((n) => n.id),
  ])
  const live = (ids: string[]) => ids.filter((c) => known.has(c))
  const saved = updateInWallet(
    catalog,
    wallet,
    { id: edit.id, enrolled: live(enrolled), skippedCredits: live(skipped) },
    today,
  )
  if (!saved.ok) return failed(DAY_ONE.staleCredit)
  if (enrolled.every((c) => known.has(c)) && skipped.every((c) => known.has(c)))
    return saved
  return {
    ...saved,
    wallet: {
      ...saved.wallet,
      cards: saved.wallet.cards.map((c) =>
        c.id === edit.id ? { ...c, enrolled, skipped_credits: skipped } : c,
      ),
    },
  }
}

// ---------------------------------------------------------------------------
// Welcome bonus: the published offer and the person's own terms side by side,
// the plan to reach the spend, and the one save that starts tracking.

export type OfferUnit = 'points' | 'credit' | 'cash'

export type OfferDraft = {
  opened: string | null
  unit: OfferUnit
  reward: number | null
  spend: number | null
  by: string | null
  spent: number
}

type OfferSpending = Spending & { source?: 'edited' | 'applied' | 'mixed' }

export type OfferScenario = {
  title: string
  monthly: string
  result: string
  fraction: number
  reaches: boolean
}

export type DayOneOffer<L> = {
  state: DayOneState
  card: L | null
  title: string
  message: string | null
  preview: string | null
  published: {
    reward: string
    terms: string
    varies: string | null
  } | null
  noPublished: string | null
  saved: { reward: string; terms: string } | null
  opened: { label: string; value: string | null } | null
  status: string | null
  question: string | null
  scenarios: OfferScenario[]
  plan: { title: string; pace: string; line: string } | null
  bills: {
    title: string
    line: string
    rows: { label: string; value: string }[]
  } | null
  how: { title: string; sections: { title: string; text: string }[] }
  confirm: string | null
  enter: string | null
  editor: {
    title: string
    lead: string
    units: { unit: OfferUnit; label: string }[]
    draft: OfferDraft
    // The saved bonus the editor opened on, handed back with the save.
    savedBonus: WalletCard['bonus'] | null
    // The spend-by day the offer's window gives from the draft's opening day.
    offerBy: string | null
    labels: {
      opened: string
      spend: string
      by: string
      spent: string
    }
    rewardNeeded: string | null
    privacy: string
    save: string
    cancel: string
  } | null
}

export const DAY_ONE_OFFER = {
  title: 'Welcome bonus',
  editorTitle: 'My offer',
  lead: 'Check the terms you accepted.',
  varies: 'Your offer may differ.',
  noPublished:
    "earnrate doesn't know a public offer for this card. You can enter yours.",
  confirm: 'Confirm my offer',
  enter: 'Enter my own offer',
  save: 'Save and track',
  cancel: 'Cancel',
  opened: 'Opened',
  ifOpened: 'If opened',
  spend: 'Spend required',
  by: 'Spend by',
  spent: 'Spent so far',
  all: 'All eligible purchases',
  food: 'Groceries and dining only',
  planTitle: 'Your plan',
  billsTitle: 'Bills I could move',
  billsLine: 'Already included in the estimate',
  rewardNeeded: 'Enter the reward from the offer you accepted.',
  confidence: 'The math is exact. Timing depends on future purchases.',
  steady: 'This assumes those purchases qualify and spending stays steady.',
  met: "You've reached the spending this bonus needs.",
  expired: 'The spend-by day has passed.',
  stale: 'Your progress changed while this was open. Check the offer again.',
  previewSave: 'Nothing is saved in a preview.',
  noReward: 'Enter the reward from your offer.',
  noSpend: 'Enter the spending your offer needs.',
  noOpened: 'Enter the day you opened the account.',
  futureOpened: "The opening day can't be in the future.",
  noBy: 'Enter the spend-by day.',
  early: "The spend-by day can't be before the opening day.",
  badSpent: 'Spent so far must be $0 or more.',
  keepMet:
    "You've already reached this bonus's spending, so its terms stay as they are.",
  pointsOnCash: 'This card earns cash back, so enter the reward in dollars.',
}

// A zero minimum can still need a purchase, which only the issuer's note
// says, so never "no spending required".
const NO_MINIMUM = 'with no minimum spend'

type WelcomeOffer = NonNullable<Card['welcome_offer']>
type WithTerms = WelcomeOffer & {
  days?: number | null
  outside?: string | null
}

const noMinimum = (catalog: Catalog, id: string, offer: WelcomeOffer) =>
  noMinimumText(withOfferDays<WithTerms>(catalog, id, offer))

const unitWord = (catalog: Catalog, card: Card) =>
  /miles$/i.test(currencyName(catalog, card.currency)) ? 'miles' : 'points'

function unitsOf(catalog: Catalog, card: Card) {
  if (card.currency === 'cash')
    return [{ unit: 'cash' as const, label: 'Cash back' }]
  return [
    { unit: 'points' as const, label: capitalize(unitWord(catalog, card)) },
    { unit: 'credit' as const, label: 'Statement credit' },
  ]
}

function rewardText(
  catalog: Catalog,
  card: Card,
  r: { points?: number | undefined; dollars?: number | undefined },
  upTo = false,
): string {
  const amount =
    r.points !== undefined
      ? `${r.points.toLocaleString('en-US')} ${unitWord(catalog, card)}`
      : money(r.dollars ?? 0)
  return `${upTo ? 'Up to ' : ''}${amount}`
}

const monthsWord = (n: number) => `${String(n)} month${n === 1 ? '' : 's'}`

const windowWord = (
  catalog: Catalog,
  id: string,
  offer: NonNullable<Card['welcome_offer']>,
) => {
  const days = offerDays(catalog, id, offer)
  return days === undefined ? monthsWord(offer.months) : `${String(days)} days`
}

const outsideWord = (catalog: Catalog, id: string, offer: WelcomeOffer) => {
  const { outside } = withOfferDays<WithTerms>(catalog, id, offer)
  return outside === null || outside === undefined ? '' : ` outside ${outside}`
}

// Whole months from the opening day to the spend-by day, when it's whole.
function wholeMonths(opened: string, by: string): number | null {
  for (let n = 1; n <= 60; n++) {
    const end = addMonths(opened, n)
    if (end === by) return n
    if (end > by) return null
  }
  return null
}

const termsText = (
  spend: number,
  opened: string,
  by: string,
  today: string,
) => {
  const months = wholeMonths(opened, by)
  return months === null
    ? `After ${money(spend)} by ${nearDate(by, today)}`
    : `After ${money(spend)} in ${monthsWord(months)}`
}

// A dollar offer on a points card can be a gift card, or a credit paid in
// parts, so only the person can say what the spending earns.
const oneReward = (card: Card, offer: NonNullable<Card['welcome_offer']>) =>
  !offer.varies && (offer.points !== undefined || card.currency === 'cash')

// A window in days is the issuer's exact one; `months` only rounds it, so
// stating both would give two deadlines.
const DAY_WINDOW = /\b(?:within|first) \d+ days\b|\bwindow is \d+ days\b/i

function draftOf(
  catalog: Catalog,
  card: Card,
  held: WalletCard | undefined,
  preview: boolean,
  opened: string | null,
  live: Card['welcome_offer'],
): OfferDraft {
  const bonus = preview ? undefined : held?.bonus
  // Saved terms lean on the offer they were saved under, ended or not. An
  // offer paid with no spending suggests no terms to track.
  const offer = bonus
    ? card.welcome_offer
    : live && live.spend > 0
      ? live
      : undefined
  const cash = card.currency === 'cash'
  if (bonus && (bonus.points !== undefined || bonus.dollars !== undefined))
    return {
      opened: bonus.opened,
      unit: cash ? 'cash' : bonus.points !== undefined ? 'points' : 'credit',
      reward: bonus.points ?? bonus.dollars ?? null,
      spend: bonus.spend ?? offer?.spend ?? null,
      by: bonusTerms(catalog, card, bonus).by ?? null,
      spent: bonus.spent,
    }
  const start =
    bonus?.opened ?? opened ?? (preview ? null : (held?.opened ?? null))
  return {
    opened: start,
    unit: cash ? 'cash' : offer?.dollars !== undefined ? 'credit' : 'points',
    // A maximum, or a reward that may not be one, is never taken as the
    // person's own offer.
    reward:
      offer && oneReward(card, offer)
        ? (offer.points ?? offer.dollars ?? null)
        : null,
    spend: bonus?.spend ?? offer?.spend ?? null,
    by:
      bonus?.by ??
      (offer && start !== null
        ? (offerDeadline(catalog, card, start) ?? null)
        : null),
    spent: bonus?.spent ?? 0,
  }
}

const termsOf = (d: OfferDraft) =>
  d.opened === null || d.spend === null || d.by === null || d.reward === null
    ? undefined
    : {
        opened: d.opened,
        spend: d.spend,
        by: d.by,
        spent: d.spent,
        ...(d.unit === 'points' ? { points: d.reward } : { dollars: d.reward }),
      }

function spendingText(
  source: 'typical' | 'edited' | 'applied' | 'mixed',
  all: number,
  food: number,
): string {
  const total = `${wholeDollars(all)} a month, including ${wholeDollars(food)} for groceries and dining`
  return source === 'typical'
    ? `Typical amounts total ${total}. Change them in My spending.`
    : source === 'mixed'
      ? `My spending totals ${total}. Unchanged rows use typical amounts.`
      : source === 'applied'
        ? `My spending totals ${total}, with purchases you added.`
        : `My spending totals ${total}.`
}

const reachMonths = (remaining: number, monthly: number) =>
  Math.max(1, Math.ceil(remaining / monthly - 1e-9))

// The offer screen for a held card, or a preview of any card's offer from
// a hypothetical opening day. `draft` is the editor's unsaved terms, worked
// out again on each change; nothing here writes.
export function dayOneOffer<L>(
  catalog: Catalog,
  wallet: Wallet | null,
  request: {
    id: string
    today: string
    preview?: boolean
    opened?: string | null
    draft?: OfferDraft | null
    icloud?: boolean
    spending: OfferSpending
  },
  cardOf: (id: string) => L,
): DayOneOffer<L> {
  const { id, today } = request
  const card = catalog.cards.find((c) => c.id === id)
  const preview = request.preview === true
  const held = wallet?.cards.find((c) => c.id === id)
  const how = { title: DAY_ONE.how, sections: [] }
  const blank = {
    preview: null,
    published: null,
    noPublished: null,
    saved: null,
    opened: null as DayOneOffer<L>['opened'] | null,
    status: null,
    question: null,
    scenarios: [],
    plan: null,
    bills: null,
    how,
    confirm: null,
    enter: null,
    editor: null,
  }
  if (!card)
    return {
      ...blank,
      state: 'unknown',
      card: null,
      title: DAY_ONE_OFFER.title,
      message: DAY_ONE.unknown,
    }
  if (!preview && !held)
    return {
      ...blank,
      state: 'gone',
      card: cardOf(id),
      title: DAY_ONE_OFFER.title,
      message: DAY_ONE.gone,
    }
  const offer =
    card.welcome_offer && inEffect(card.welcome_offer, today)
      ? card.welcome_offer
      : undefined
  const issuer =
    catalog.issuers.find((i) => i.id === card.issuer)?.name ?? card.issuer
  const savedBonus = preview ? undefined : held?.bonus
  const savedTerms = savedBonus ? bonusTerms(catalog, card, savedBonus) : null
  const draft =
    request.draft ??
    draftOf(
      catalog,
      card,
      held,
      preview,
      request.opened ?? (preview ? today : null),
      offer,
    )
  const ownTerms = termsOf(draft)
  // A preview of a variable offer works out the plan at its published
  // maximum: only a save ever takes a reward as the person's own. An editor
  // draft is planned only on its own complete terms.
  const terms =
    ownTerms ??
    (offer &&
    request.draft == null &&
    draft.opened !== null &&
    draft.spend !== null &&
    draft.by !== null
      ? {
          opened: draft.opened,
          spend: draft.spend,
          by: draft.by,
          spent: draft.spent,
          ...(offer.points !== undefined
            ? { points: offer.points }
            : { dollars: offer.dollars ?? 0 }),
        }
      : undefined)
  const base = preview
    ? (wallet ?? { cards: [], valuations: {}, memberships: [] })
    : (wallet as Wallet)
  // An unfinished draft is planned as no terms, never as the saved ones.
  const unfinished = request.draft != null && terms === undefined
  const plan = bonusPlan({
    catalog,
    wallet: preview
      ? { ...base, cards: base.cards.filter((c) => c.id !== id) }
      : unfinished
        ? {
            ...base,
            cards: base.cards.map((c) =>
              c.id === id ? { ...c, bonus: undefined } : c,
            ),
          }
        : base,
    id,
    today,
    ...(terms ? { terms } : {}),
    spending: request.spending,
  })
  const { status, forecast } = plan
  const spend = status.spend
  const deadline = status.deadline
  // A miss never rounds up to the goal.
  const reached = (s: { projected: number; reaches: boolean }) => {
    const total = roundCents(status.spent + s.projected)
    return money(
      !s.reaches && spend !== null && total >= spend
        ? roundCents(spend - 0.01)
        : total,
    )
  }
  // Whole months, unless rounding up would end past the spend-by day.
  const takes = (s: { monthly: number; finish: string | null }) => {
    const n = reachMonths(status.remaining ?? 0, s.monthly)
    return s.finish && deadline && addMonths(today, n) > deadline
      ? {
          result: `By ${nearDate(s.finish, today)}`,
          text: `until about ${nearDate(s.finish, today)}`,
        }
      : { result: `About ${monthsWord(n)}`, text: `about ${monthsWord(n)}` }
  }
  const scenarios: OfferScenario[] =
    forecast && spend !== null
      ? [
          { title: DAY_ONE_OFFER.all, s: forecast.all },
          { title: DAY_ONE_OFFER.food, s: forecast.groceriesAndDining },
        ].map(({ title, s }) => ({
          title,
          monthly: `${money(s.monthly)} a month`,
          result:
            s.reaches && s.monthly > 0
              ? takes(s).result
              : `${reached(s)} of ${money(spend)}`,
          fraction: Math.min(1, s.percent / 100),
          reaches: s.reaches,
        }))
      : []
  const statusText =
    status.state === 'met'
      ? DAY_ONE_OFFER.met
      : status.state === 'expired'
        ? DAY_ONE_OFFER.expired
        : status.state === 'open' && status.remaining !== null && deadline
          ? plan.dueToday
            ? `Due today · ${money(status.remaining)} left`
            : `${money(status.remaining)} left by ${nearDate(deadline, today)}`
          : null
  const conditions = offer?.note ? ` ${offer.note}` : ''
  const offerSection = !offer
    ? DAY_ONE_OFFER.noPublished
    : offer.spend > 0
      ? `${issuer} lists ${lowerFirst(rewardText(catalog, card, offer, offer.varies === true))} for ${money(offer.spend)} in eligible purchases${offer.note && DAY_WINDOW.test(offer.note) ? '' : ` in ${windowWord(catalog, card.id, offer)}`}.${offer.varies ? ' Your offer may be lower, or you may have no offer.' : ''}${conditions}`
      : `${issuer} lists ${lowerFirst(rewardText(catalog, card, offer, offer.varies === true))} ${NO_MINIMUM}.${conditions}`
  // Terms filled in from the public offer are never the person's own.
  const entered =
    request.draft != null ||
    savedBonus?.points !== undefined ||
    savedBonus?.dollars !== undefined
  const savedBy = savedBonus?.by && nearDate(savedBonus.by, today)
  const ownSection =
    entered && ownTerms && draft.reward !== null
      ? `You entered ${lowerFirst(rewardText(catalog, card, ownTerms))} for ${money(ownTerms.spend)} by ${nearDate(ownTerms.by, today)}.`
      : savedBonus?.spend !== undefined
        ? `You entered ${money(savedBonus.spend)} to spend${savedBy ? ` by ${savedBy}` : ''}.`
        : savedBy
          ? `You entered a spend-by day of ${savedBy}.`
          : null
  const eligibility = preview
    ? (plan.eligibility?.text ?? plan.repeatRule)
    : plan.repeatRule
  const checked = offer ? plan.published?.checked : undefined
  const sections = [
    ...(ownSection ? [{ title: 'Your offer', text: ownSection }] : []),
    { title: 'Offer', text: offerSection },
    ...(eligibility
      ? [
          {
            title: 'Eligibility',
            text: preview
              ? eligibility
              : `${eligibility} Check the offer you accepted.`,
          },
        ]
      : []),
    ...(forecast
      ? [
          {
            title: 'Spending',
            text: `${spendingText(forecast.source, forecast.all.monthly, forecast.groceriesAndDining.monthly)} ${DAY_ONE_OFFER.steady}${
              forecast.excluded.length > 0
                ? ` Left out: ${listed(forecast.excluded.map((e) => lowerFirst(e.label)))}.`
                : ''
            }`,
          },
          {
            title: 'Estimate',
            text: `${
              forecast.all.reaches && forecast.all.monthly > 0 && spend !== null
                ? `At ${money(forecast.all.monthly)} a month, ${status.spent > 0 ? `the ${money(status.remaining ?? 0)} left` : money(spend)} takes ${takes(forecast.all).text}.`
                : `At ${money(forecast.all.monthly)} a month, you'd reach ${reached(forecast.all)} by ${nearDate(deadline ?? today, today)}.`
            }${
              forecast.groceriesAndDining.reaches
                ? ''
                : ` Groceries and dining alone reach ${reached(forecast.groceriesAndDining)} by ${nearDate(deadline ?? today, today)}.`
            } Only ${issuer} can confirm what counts.`,
          },
          { title: 'Confidence', text: DAY_ONE_OFFER.confidence },
        ]
      : []),
    ...(checked
      ? [{ title: 'Checked', text: `Offer checked ${shortDate(checked.day)}` }]
      : []),
  ]
  const months =
    status.opened && deadline ? wholeMonths(status.opened, deadline) : null
  const remainingMonths =
    forecast && Number.isInteger(forecast.monthsLeft)
      ? forecast.monthsLeft
      : null
  return {
    state: preview ? 'preview' : 'held',
    card: cardOf(id),
    title: DAY_ONE_OFFER.title,
    message: null,
    preview: preview ? DAY_ONE.preview : null,
    published: offer
      ? {
          reward: rewardText(catalog, card, offer, offer.varies === true),
          terms:
            offer.spend > 0
              ? `After ${money(offer.spend)}${outsideWord(catalog, card.id, offer)} in ${windowWord(catalog, card.id, offer)}`
              : capitalize(
                  noMinimum(catalog, card.id, offer).replace(/^with /, ''),
                ),
          varies:
            offer.varies || (offer.spend > 0 && !oneReward(card, offer))
              ? DAY_ONE_OFFER.varies
              : null,
        }
      : null,
    noPublished: offer ? null : DAY_ONE_OFFER.noPublished,
    saved:
      savedBonus &&
      (savedBonus.points !== undefined || savedBonus.dollars !== undefined) &&
      savedTerms?.spend !== undefined &&
      savedTerms.by !== undefined
        ? {
            reward: rewardText(catalog, card, savedBonus),
            terms: termsText(
              savedTerms.spend,
              savedBonus.opened,
              savedTerms.by,
              today,
            ),
          }
        : null,
    opened: {
      label: preview ? DAY_ONE_OFFER.ifOpened : DAY_ONE_OFFER.opened,
      value: draft.opened === null ? null : shortDate(draft.opened),
    },
    status: preview ? null : statusText,
    question:
      forecast && spend !== null && deadline
        ? `Could I reach ${money(spend)} by ${nearDate(deadline, today)}?`
        : null,
    scenarios,
    plan:
      forecast && spend !== null && deadline
        ? {
            title: DAY_ONE_OFFER.planTitle,
            pace: `${money(forecast.requiredMonthly)} a month`,
            line:
              remainingMonths !== null &&
              (months === null || remainingMonths <= months)
                ? `For ${monthsWord(remainingMonths)} to reach ${money(spend)}`
                : `Until ${nearDate(deadline, today)} to reach ${money(spend)}`,
          }
        : null,
    bills:
      forecast && forecast.bills.length > 0
        ? {
            title: DAY_ONE_OFFER.billsTitle,
            line: DAY_ONE_OFFER.billsLine,
            rows: forecast.bills.map((b) => ({
              label: b.label,
              value: wholeDollars(b.monthly),
            })),
          }
        : null,
    how: { title: DAY_ONE.how, sections },
    confirm:
      offer && offer.spend > 0 && !preview ? DAY_ONE_OFFER.confirm : null,
    enter: preview ? null : DAY_ONE_OFFER.enter,
    editor: preview
      ? null
      : {
          title: DAY_ONE_OFFER.editorTitle,
          lead: DAY_ONE_OFFER.lead,
          units: unitsOf(catalog, card),
          draft,
          savedBonus: savedBonus ?? null,
          offerBy:
            draft.opened !== null &&
            (savedBonus ? card.welcome_offer : offer && offer.spend > 0)
              ? (offerDeadline(catalog, card, draft.opened) ?? null)
              : null,
          labels: {
            opened: DAY_ONE_OFFER.opened,
            spend: DAY_ONE_OFFER.spend,
            by: DAY_ONE_OFFER.by,
            spent: DAY_ONE_OFFER.spent,
          },
          rewardNeeded:
            draft.reward === null ? DAY_ONE_OFFER.rewardNeeded : null,
          privacy:
            request.icloud === false ? DAY_ONE.icloudOff : DAY_ONE.icloudOn,
          save: DAY_ONE_OFFER.save,
          cancel: DAY_ONE_OFFER.cancel,
        },
  }
}

export type OfferSave =
  WalletChange | { ok: false; error: string; confirm: true }

const sameBonus = (
  a: WalletCard['bonus'] | null | undefined,
  b: WalletCard['bonus'] | null | undefined,
) => {
  const key = (x: WalletCard['bonus'] | null | undefined) =>
    x
      ? JSON.stringify(
          Object.entries(x)
            .filter(([, v]) => v !== undefined)
            .sort(([k], [l]) => k.localeCompare(l)),
        )
      : 'none'
  return key(a) === key(b)
}

const isDate = (d: string | null): d is string =>
  d !== null && IsoDate.safeParse(d).success

// The editor's one save: complete terms, the card's opening day with the
// bonus's, recorded progress kept unless the editor changed it.
export function dayOneOfferSave(
  catalog: Catalog,
  wallet: Wallet | null,
  request: {
    id: string
    today: string
    draft: OfferDraft
    savedBonus: WalletCard['bonus'] | null
    // Set once the person has seen and accepted a new spend-by day.
    moveDeadline?: boolean
    preview?: boolean
  },
): OfferSave {
  const { id, today, draft } = request
  if (request.preview === true) return failed(DAY_ONE_OFFER.previewSave)
  const card = catalog.cards.find((c) => c.id === id)
  const held = wallet?.cards.find((c) => c.id === id)
  if (!card || !held || !wallet) return failed(DAY_ONE.gone)
  if (!sameBonus(held.bonus, request.savedBonus))
    return failed(DAY_ONE_OFFER.stale)
  const { opened, reward, spend, by, spent } = draft
  if (!isDate(opened)) return failed(DAY_ONE_OFFER.noOpened)
  if (opened > today) return failed(DAY_ONE_OFFER.futureOpened)
  if (!isDate(by)) return failed(DAY_ONE_OFFER.noBy)
  if (by < opened) return failed(DAY_ONE_OFFER.early)
  if (draft.unit === 'points' && card.currency === 'cash')
    return failed(DAY_ONE_OFFER.pointsOnCash)
  const points = draft.unit === 'points'
  if (
    reward === null ||
    !(points ? WelcomePointsInput : WelcomeDollarsInput).safeParse(reward)
      .success
  )
    return failed(DAY_ONE_OFFER.noReward)
  if (spend === null || !Number.isFinite(spend) || spend <= 0)
    return failed(DAY_ONE_OFFER.noSpend)
  if (!Number.isFinite(spent) || spent < 0)
    return failed(DAY_ONE_OFFER.badSpent)
  const was = held.bonus
  const before = was
    ? bonusPlan({ catalog, wallet, id, today, spending: NO_SPENDING }).status
    : null
  if (
    was?.met !== undefined &&
    (was.opened !== opened || before?.spend !== spend || before.deadline !== by)
  )
    return failed(DAY_ONE_OFFER.keepMet)
  if (
    before?.deadline &&
    before.deadline !== by &&
    request.moveDeadline !== true
  )
    return {
      ok: false,
      error: `This moves your spend-by day from ${nearDate(before.deadline, today)} to ${nearDate(by, today)}.`,
      confirm: true,
    }
  return updateInWallet(
    catalog,
    wallet,
    {
      id,
      ...(held.opened === opened ? {} : { opened }),
      bonus: {
        opened,
        spend,
        by,
        ...(spent === (was?.spent ?? 0) && was?.opened === opened
          ? {}
          : { spent }),
        ...(points ? { points: reward } : { dollars: reward }),
        // A cash card's editor has no credit choice, so a saved fixed
        // credit stays one: cash back pools at the wallet's point value.
        ...(draft.unit === 'credit' ||
        (draft.unit === 'cash' && was?.statement_credit === true)
          ? { statementCredit: true }
          : {}),
      },
    },
    today,
  )
}

const NO_SPENDING: OfferSpending = { lines: [], typical: true }
