import {
  changedMarks,
  heldMarks,
  settledMarks,
  type MarksChange,
} from '../../src/engine/credit-marks.ts'
import { dayOne } from '../../src/engine/day-one.ts'
import {
  updateInWallet,
  type WalletChange,
} from '../../src/engine/wallet-change.ts'
import {
  capitalize,
  CREDIT_THIS_PERIOD,
  listed,
  lowerFirst,
  money,
  wholeDollars,
} from '../../src/engine/text.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'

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
      : setup.with !== null
        ? `${capitalize(setup.verb)} ${setup.with} with the card`
        : listedSetup
          ? `Set up with ${issuer}`
          : `${capitalize(setup.verb)} with ${issuer}`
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
    setup: setup === null ? null : `${action} first`,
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
  const marks = settledMarks(
    card,
    held,
    changedMarks(heldMarks(card, held), change),
  )
  if (edit.answer === 'clear' && marks.skipped.includes(edit.credit))
    return failed(DAY_ONE.paidOut)
  return updateInWallet(
    catalog,
    wallet,
    { id: edit.id, enrolled: marks.used, skippedCredits: marks.skipped },
    today,
  )
}
