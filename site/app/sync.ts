// Wallet sync with Claude: every change on My wallet is an operation in the
// hosted wallet API's format (the MCP tool's name and input). Not synced,
// it's applied here with the shared wallet-change rules; synced, it's sent
// to /api/wallet on this site's own origin, which holds the sign-in in a
// cookie this script can't read. Nothing else is ever sent.
import { tracksUse } from '../../src/engine/credits.ts'
import { picksAhead } from '../../src/engine/dated-actions.ts'
import { capByKey } from '../../src/engine/evaluate.ts'
import { pickPeriod } from '../../src/engine/link-codes.ts'
import {
  choicePeriod,
  localToday,
  periodKey,
} from '../../src/engine/periods.ts'
import type { SetupNote } from '../../src/engine/setup.ts'
import { listedFew } from '../../src/engine/text.ts'
import { EMPTY_WALLET } from '../../src/engine/transient.ts'
import {
  addToWallet,
  removeFromWallet,
  updateInWallet,
  withMemberships,
  pastCardInputOf,
  pastFromHeld,
  withPastCards,
  withSkippedIssuers,
  withValuations,
  type CardInput,
  type PastCardInput,
  type WalletChange,
} from '../../src/engine/wallet-change.ts'
import { listedPicks } from '../../src/engine/wallet-on.ts'
import type { Card } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import {
  FIXED_WELCOME_UNSUPPORTED,
  hasFixedWelcomeCredit,
  type PastCard,
  type Wallet,
  type WalletCard,
} from '../../src/schema/wallet.ts'
import {
  countsForRepeat,
  type MonthAsk,
} from '../../src/engine/repeat-bonus.ts'
import { CODE_NOTICE_DAYS } from '../../remote/src/policy.ts'
import { SYNC_HEADER } from '../api.ts'
import { normalizeWallet } from './saved-wallet.ts'

// add_card and update_card's input: CardInput with the card as `cardId`.
export type CardChangeInput = Omit<CardInput, 'id'> & { cardId: string }

// The changes this page makes, applied here or by the hosted server.
export type LocalOp =
  | { tool: 'add_card'; input: CardChangeInput }
  | {
      tool: 'restore_card'
      input: Omit<CardChangeInput, 'bonus'> & {
        bonus: NonNullable<WalletCard['bonus']>
      }
    }
  | { tool: 'update_card'; input: CardChangeInput }
  | {
      tool: 'remove_card'
      input: {
        cardId: string
        keepHistory?: boolean
        expectedBonus: NonNullable<WalletCard['bonus']> | null
      }
    }
  | { tool: 'set_card_history'; input: { pastCards: PastCardOpInput[] } }
  | {
      tool: 'set_memberships'
      input: { memberships?: string[]; skippedIssuers?: string[] }
    }
  | {
      tool: 'set_point_values'
      input: { values: Record<string, number | null> }
    }

// Replacing the whole wallet goes only through import_wallet, with its
// confirmation; locally an import just replaces the browser's copy.
export type WalletOp =
  LocalOp | { tool: 'import_wallet'; input: { yaml: string; replace: true } }

// What a change did, for My wallet's message line: what the changed card
// still needs, or the refusal in the rules' own words.
export type Outcome =
  { ok: true; notes: SetupNote[] } | { ok: false; error: string }

export const cardChangeOf = ({ id, ...rest }: CardInput): CardChangeInput => ({
  cardId: id,
  ...rest,
})

const cardInputOf = ({ cardId, ...rest }: CardChangeInput): CardInput => ({
  id: cardId,
  ...rest,
})

export const addOp = (cardId: string): LocalOp => ({
  tool: 'add_card',
  input: { cardId },
})
export const updateOp = (input: CardInput): LocalOp => ({
  tool: 'update_card',
  input: cardChangeOf(input),
})
// Undo must restore the same snapshot Remove checked. The quick pickers
// and Undo after a plain add expect a card with no bonus.
export const removeOp = (
  card: string | WalletCard,
  keepHistory = false,
): LocalOp => ({
  tool: 'remove_card',
  input: {
    cardId: typeof card === 'string' ? card : card.id,
    expectedBonus: typeof card === 'string' ? null : (card.bonus ?? null),
    ...(keepHistory ? { keepHistory } : {}),
  },
})

// set_card_history's input for one card: months YYYY-MM, 'none' for a card
// that never paid a bonus.
export type PastCardOpInput = Omit<PastCardInput, 'id'> & { cardId: string }

export const pastCardOpInput = (p: PastCard): PastCardOpInput => {
  const { id, ...rest } = pastCardInputOf(p)
  return { cardId: id, ...rest }
}

export const historyOp = (pastCards: PastCardOpInput[]): LocalOp => ({
  tool: 'set_card_history',
  input: { pastCards },
})

// The change that saves the month a repeat-bonus note asked for: a held
// card's bonus month, or one entry of the card history. Null when the
// entry it names is gone.
export function monthAskOp(
  wallet: Wallet,
  ask: MonthAsk,
  month: string,
): LocalOp | null {
  if (ask.held)
    return ask.field === 'bonus_received' &&
      wallet.cards.some((c) => c.id === ask.cardId)
      ? updateOp({ id: ask.cardId, bonusReceived: month })
      : null
  const past = wallet.past_cards ?? []
  if (ask.pastIndex === null || past[ask.pastIndex]?.id !== ask.cardId)
    return null
  return historyOp(
    past
      .map((p, i) => (i === ask.pastIndex ? { ...p, [ask.field]: month } : p))
      .map(pastCardOpInput),
  )
}

// Removing a card from the site: the removal alone, and the history change
// that keeps it under Cards you've had, offered only for a card an
// issuer's repeat-bonus rule can count, and only made if the person taps.
export function removalOps(
  catalog: Catalog,
  wallet: Wallet,
  cardId: string,
  today: string,
): { remove: LocalOp; keep: LocalOp | null } {
  const held = wallet.cards.find((c) => c.id === cardId)
  return {
    remove: removeOp(held ?? cardId),
    keep:
      held && countsForRepeat(catalog, cardId)
        ? historyOp(
            [...(wallet.past_cards ?? []), pastFromHeld(held, today)].map(
              pastCardOpInput,
            ),
          )
        : null,
  }
}
export const membershipsOp = (memberships: string[]): LocalOp => ({
  tool: 'set_memberships',
  input: { memberships },
})
export const skippedIssuersOp = (skippedIssuers: string[]): LocalOp => ({
  tool: 'set_memberships',
  input: { skippedIssuers },
})
export const pointValueOp = (
  currency: string,
  cents: number | null,
): LocalOp => ({
  tool: 'set_point_values',
  input: { values: { [currency]: cents } },
})
export const importOp = (yaml: string): WalletOp => ({
  tool: 'import_wallet',
  input: { yaml, replace: true },
})

const failed = (error: string): WalletChange => ({ ok: false, error })

// What an operation does to this browser's wallet, by the same rules the
// hosted server uses.
export function applyLocally(
  catalog: Catalog,
  wallet: Wallet | null,
  op: LocalOp,
  today: string,
): WalletChange {
  if (
    (wallet && hasFixedWelcomeCredit(wallet)) ||
    (op.tool === 'restore_card' && op.input.bonus.statement_credit) ||
    ((op.tool === 'add_card' || op.tool === 'update_card') &&
      op.input.bonus?.statementCredit)
  )
    return failed(FIXED_WELCOME_UNSUPPORTED)
  switch (op.tool) {
    case 'add_card':
      return addToWallet(catalog, wallet, cardInputOf(op.input), today)
    case 'restore_card': {
      const { bonus, ...input } = op.input
      return addToWallet(catalog, wallet, cardInputOf(input), today, bonus)
    }
    case 'update_card':
      return wallet
        ? updateInWallet(catalog, wallet, cardInputOf(op.input), today)
        : failed('Add a card first.')
    case 'remove_card':
      return wallet
        ? removeFromWallet(
            wallet,
            op.input.cardId,
            op.input.keepHistory === true ? { today } : null,
          )
        : failed('Add a card first.')
    case 'set_card_history':
      return withPastCards(
        catalog,
        wallet ?? EMPTY_WALLET,
        op.input.pastCards.map(({ cardId, ...rest }) => ({
          id: cardId,
          ...rest,
        })),
        today,
      )
    case 'set_memberships': {
      const { memberships, skippedIssuers } = op.input
      const withSkip =
        skippedIssuers === undefined
          ? null
          : withSkippedIssuers(catalog, wallet ?? EMPTY_WALLET, skippedIssuers)
      if (withSkip && !withSkip.ok) return withSkip
      const base = withSkip ? withSkip.wallet : (wallet ?? EMPTY_WALLET)
      return memberships === undefined
        ? (withSkip ?? failed('Give memberships.'))
        : withMemberships(catalog, base, memberships)
    }
    case 'set_point_values':
      return withValuations(catalog, wallet ?? EMPTY_WALLET, op.input.values)
  }
}

// The picks saved as this period's own, as the card lists them: one it
// doesn't would have the whole change refused.
function listedNow(
  card: Card,
  held: WalletCard,
  today: string,
): Record<string, string[]> | null {
  const { chosen } = held
  const period = choicePeriod(card)
  if (!chosen || !period || chosen.period !== periodKey(period, today, null))
    return null
  const picks = card.choices
    .map((c) => [c.id, listedPicks(c, chosen.picks[c.id] ?? [])] as const)
    .filter(([, ids]) => ids.length > 0)
  return picks.length > 0 ? Object.fromEntries(picks) : null
}

// Only current-period totals carry over. Both sets of picks go as saved, with
// their periods: one alone, or filed again under today's, can bring back
// older picks. This period's go as picks too, for a server from before `chosen`;
// a newer one lets `chosen` win. A saved bonus travels separately so add_card
// never treats it as a new reward.
export function heldToInput(
  catalog: Catalog,
  held: WalletCard,
  today: string,
): CardInput {
  const input: CardInput = { id: held.id }
  if (held.added) input.added = held.added
  if (held.checkout_label) input.checkoutLabel = held.checkout_label
  if (held.anniversary) input.anniversary = held.anniversary
  if (held.opened) input.opened = held.opened
  if (held.activated.length > 0) input.activated = held.activated
  if (held.enrolled && held.enrolled.length > 0) input.enrolled = held.enrolled
  if (held.chosen) input.chosen = held.chosen
  if (held.next_chosen) input.nextChosen = held.next_chosen
  const card = catalog.cards.find((c) => c.id === held.id)
  if (held.bonus_received !== undefined)
    input.bonusReceived =
      held.bonus_received === false ? 'none' : held.bonus_received
  if (!card) return input
  const picks = listedNow(card, held, today)
  if (picks) input.picks = picks
  const anniversary = held.anniversary ?? null
  const now = (period: Parameters<typeof periodKey>[0]) =>
    periodKey(period, today, anniversary)
  const caps = Object.entries(held.cap_usage).filter(([key, u]) => {
    const cap = capByKey(card, key)
    return cap !== undefined && u.period === now(cap.period)
  })
  if (caps.length > 0)
    input.capSpent = Object.fromEntries(caps.map(([k, u]) => [k, u.spent]))
  const milestones = Object.entries(held.milestone_usage ?? {}).filter(
    ([id, u]) => {
      const m = card.milestones.find((x) => x.id === id)
      return m !== undefined && u.period === now(m.period)
    },
  )
  if (milestones.length > 0)
    input.milestoneSpent = Object.fromEntries(
      milestones.map(([k, u]) => [k, u.spent]),
    )
  const credits = Object.entries(held.credit_usage ?? {}).filter(([id, u]) => {
    const c = card.credits.find((x) => x.id === id)
    return c !== undefined && tracksUse(c) && u.period === now(c.period)
  })
  if (credits.length > 0)
    input.creditUsed = Object.fromEntries(credits.map(([k, u]) => [k, u.used]))
  const skipped = (held.skipped_credits ?? []).filter(
    (id) =>
      card.credits.some((c) => c.id === id) ||
      card.free_nights.some((n) => n.id === id),
  )
  if (skipped.length > 0) input.skippedCredits = skipped
  const worth = Object.entries(held.night_values ?? {}).filter(([id]) =>
    card.free_nights.some((n) => n.id === id),
  )
  if (worth.length > 0) input.nightValues = Object.fromEntries(worth)
  return input
}

export function restoreOp(
  catalog: Catalog,
  held: WalletCard,
  today: string,
): LocalOp {
  const input = cardChangeOf(heldToInput(catalog, held, today))
  return held.bonus
    ? { tool: 'restore_card', input: { ...input, bonus: held.bonus } }
    : { tool: 'add_card', input }
}

// "Combine them": every card from both, the Claude wallet's settings where a
// card is in both, the memberships of both, and point values from both (the
// Claude wallet's where both set one). On a card with picks made ahead, a
// quarter's that only this browser has carry over too. Sent as changes, never
// as a whole wallet.
export function combineOps(
  catalog: Catalog,
  claude: Wallet,
  browser: Wallet,
  today: string,
): LocalOp[] {
  const held = new Set(claude.cards.map((c) => c.id))
  const ops: LocalOp[] = browser.cards
    .filter((c) => !held.has(c.id))
    .map((c) => restoreOp(catalog, c, today))
  for (const mine of browser.cards) {
    const theirs = claude.cards.find((c) => c.id === mine.id)
    const card = catalog.cards.find((c) => c.id === mine.id)
    if (!theirs || !card || !picksAhead(catalog, card.id, today)) continue
    const now = pickPeriod(card, today)
    if (now === null) continue
    const own = [theirs.chosen, theirs.next_chosen].flatMap(
      (s) => s?.period ?? [],
    )
    const picks = own.includes(now) ? null : listedNow(card, mine, today)
    const next = mine.next_chosen
    const ahead =
      next && next.period >= now && !own.some((p) => p >= next.period)
    if (picks || ahead)
      ops.push(
        updateOp({
          id: mine.id,
          ...(picks ? { picks } : {}),
          ...(ahead ? { nextChosen: next } : {}),
        }),
      )
  }
  const memberships = [
    ...new Set([...claude.memberships, ...browser.memberships]),
  ]
  if (memberships.length > claude.memberships.length)
    ops.push(membershipsOp(memberships))
  const skipped = [
    ...new Set([
      ...(claude.skipped_issuers ?? []),
      ...(browser.skipped_issuers ?? []),
    ]),
  ]
  if (skipped.length > (claude.skipped_issuers ?? []).length)
    ops.push(skippedIssuersOp(skipped))
  // The history keeps every card either side had; where both list a card,
  // the Claude wallet's entry stays.
  const theirs = claude.past_cards ?? []
  const added = (browser.past_cards ?? []).filter(
    (p) => !theirs.some((c) => c.id === p.id),
  )
  if (added.length > 0)
    ops.push(historyOp([...theirs, ...added].map(pastCardOpInput)))
  // A point value only this browser set carries over; where both set one,
  // the Claude wallet's stays.
  const values = Object.fromEntries(
    Object.entries(browser.valuations).flatMap(([currency, v]) => {
      const cents = typeof v === 'number' ? v : v.value
      return currency in claude.valuations || cents === undefined
        ? []
        : [[currency, cents]]
    }),
  )
  if (Object.keys(values).length > 0)
    ops.push({ tool: 'set_point_values', input: { values } })
  return ops
}

const isEmpty = (w: Wallet | null) =>
  !w ||
  (w.cards.length === 0 &&
    w.memberships.length === 0 &&
    Object.keys(w.valuations).length === 0 &&
    (w.skipped_issuers ?? []).length === 0 &&
    (w.past_cards ?? []).length === 0)

// The day each card was added differs between two wallets that were each
// given the same cards, and says nothing worth choosing between.
const sameWallet = (a: Wallet, b: Wallet) => {
  const parts = (w: Wallet) =>
    JSON.stringify([
      w.cards.map(({ added: _, ...card }) => card),
      w.memberships,
      w.valuations,
      w.skipped_issuers,
      w.past_cards,
    ])
  return parts(a) === parts(b)
}

// Order-free and blind to empty values, so a field one side leaves out and
// the other holds empty doesn't count as a difference.
function canonical(v: unknown): unknown {
  if (v === undefined || v === null) return null
  if (Array.isArray(v)) {
    if (v.length === 0) return null
    return v
      .map(canonical)
      .map((x) => JSON.stringify(x))
      .sort()
  }
  if (typeof v === 'object') {
    const entries = Object.entries(v)
      .map(([k, x]) => [k, canonical(x)] as const)
      .filter(([, x]) => x !== null)
      .sort(([a], [b]) => a.localeCompare(b))
    return entries.length === 0 ? null : entries
  }
  return v
}

const differs = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a)) !== JSON.stringify(canonical(b))

const CARD_PARTS: [string, (keyof WalletCard)[]][] = [
  ['picks', ['chosen', 'next_chosen']],
  ['activations', ['activated']],
  ['credits', ['enrolled', 'credit_usage', 'skipped_credits', 'night_values']],
  ['bonus progress', ['bonus', 'bonus_received', 'milestone_usage']],
  ['spending totals', ['cap_usage']],
  ['card dates', ['anniversary', 'opened']],
  ['checkout labels', ['checkout_label']],
]

// What the two wallets hold differently beyond which cards they have, for
// the first-connection choice: "credits on Amex Platinum", "point values".
export function walletDifferences(
  claude: Wallet,
  browser: Wallet,
  name: (id: string) => string,
): string[] {
  const theirs = new Map(claude.cards.map((c) => [c.id, c]))
  const both = browser.cards.flatMap((mine) => {
    const other = theirs.get(mine.id)
    return other ? [[mine, other] as const] : []
  })
  const parts = CARD_PARTS.flatMap(([label, fields]) => {
    const names = both
      .filter(([a, b]) => fields.some((f) => differs(a[f], b[f])))
      .map(([a]) => name(a.id))
    return names.length > 0 ? [`${label} on ${listedFew(names)}`] : []
  })
  if (differs(claude.memberships, browser.memberships))
    parts.push('memberships')
  if (differs(claude.valuations, browser.valuations)) parts.push('point values')
  if (differs(claude.skipped_issuers, browser.skipped_issuers))
    parts.push('banks left out of next-card answers')
  if (differs(claude.past_cards, browser.past_cards))
    parts.push("cards you've had")
  const order = (w: Wallet) => w.cards.map((c) => c.id).join(' ')
  const sameCards =
    claude.cards.length === browser.cards.length &&
    browser.cards.every((c) => theirs.has(c.id))
  if (parts.length === 0 && sameCards && order(claude) !== order(browser))
    parts.push('the order of the cards')
  return parts
}

// The browser's wallet, keeping settings the Claude wallet has and the
// browser doesn't: for a first connection where only the browser has cards.
export function keepClaudeSettings(claude: Wallet, browser: Wallet): Wallet {
  const skipped = [
    ...new Set([
      ...(claude.skipped_issuers ?? []),
      ...(browser.skipped_issuers ?? []),
    ]),
  ]
  return {
    ...browser,
    memberships: [...new Set([...claude.memberships, ...browser.memberships])],
    valuations: { ...claude.valuations, ...browser.valuations },
    ...(skipped.length > 0 ? { skipped_issuers: skipped } : {}),
  }
}

// What the first connection does: ask only when both sides have cards and
// they differ; otherwise use the side that has cards (or anything at all).
export type FirstConnection = 'claude' | 'browser' | 'same' | 'ask'

export function firstConnection(
  claude: Wallet,
  browser: Wallet | null,
): FirstConnection {
  if (!browser || isEmpty(browser)) return isEmpty(claude) ? 'same' : 'claude'
  if (sameWallet(claude, browser)) return 'same'
  const claudeCards = claude.cards.length > 0
  const browserCards = browser.cards.length > 0
  if (claudeCards && browserCards) return 'ask'
  if (browserCards) return 'browser'
  if (claudeCards) return 'claude'
  return isEmpty(claude) ? 'browser' : 'claude'
}

// Sign-in comes back to /#wallet&sync=on (or canceled, failed), and
// earnrate.dev/connect opens /#wallet&connect. Read once, then dropped from
// the address.
export type SyncReturn = 'on' | 'canceled' | 'failed'

export function syncReturn(hash: string): {
  sync: SyncReturn | null
  connect: boolean
  hash: string
} {
  const parts = hash.replace(/^#/, '').split('&')
  const value = parts.find((p) => p.startsWith('sync='))?.slice(5)
  const kept = parts.filter(
    (p) => p !== '' && p !== 'connect' && !p.startsWith('sync='),
  )
  return {
    sync:
      value === 'on' || value === 'canceled' || value === 'failed'
        ? value
        : null,
    connect: parts.includes('connect'),
    hash: kept.length > 0 ? `#${kept.join('&')}` : '',
  }
}

// Any page could link to #wallet&sync=on, so the return counts only in the
// tab that pressed connect: it marks its own session storage with which
// button just before leaving for sign-in, and the mark is read and cleared
// on the next load.
export const SIGN_INS = ['plain', 'new', 'code', 'new-code'] as const
export type SignIn = (typeof SIGN_INS)[number]
const STARTED = 'earnrate:sync-started'

export function signInStarted(which: SignIn = 'plain'): void {
  try {
    sessionStorage.setItem(STARTED, which)
  } catch {
    // Without storage the return can't be told from a link, so it's ignored.
  }
}

export function takeSignInStarted(): SignIn | null {
  try {
    const started = sessionStorage.getItem(STARTED)
    sessionStorage.removeItem(STARTED)
    // '1' is from the page before this version, left open across a deploy.
    return started === '1'
      ? 'plain'
      : (SIGN_INS.find((s) => s === started) ?? null)
  } catch {
    return null
  }
}

// "Dec 25", in the reader's own time.
export const monthDay = (at: string): string =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(
    new Date(at),
  )

// "today", or "Dec 25".
export const changedDay = (at: string, now = new Date()): string =>
  new Date(at).toDateString() === now.toDateString() ? 'today' : monthDay(at)

// `earnrate:sync` in this browser: whether it syncs, and when the recovery code
// last changed, as the server last said.
export type SyncSaved = { on: boolean; codeChanged?: string | null }

// The change to still tell someone about once this browser stopped syncing.
export function changeAfterStop(
  { on, codeChanged }: SyncSaved,
  now = Date.now(),
): string | null {
  const at = codeChanged ?? ''
  return !on && now - Date.parse(at) < CODE_NOTICE_DAYS * 24 * 60 * 60 * 1000
    ? at
    : null
}

// Whether My wallet can be changed right now, and what to say if not.
export function editState({
  synced,
  online,
  busy,
}: {
  synced: boolean
  online: boolean
  busy: boolean
}): { locked: boolean; note: string | null } {
  if (synced && !online) return { locked: true, note: NEEDS_CONNECTION }
  return { locked: busy, note: null }
}

export type SyncResult =
  // codeChanged: when the recovery code changed, if that was in the last 30
  // days; left out by a change's answer.
  | { kind: 'ok'; wallet: Wallet; codeChanged?: string | null }
  | { kind: 'refused'; error: string }
  | { kind: 'ended' } // signed out: code changed, wallet deleted, or expired
  | { kind: 'offline' } // no connection, or earnrate's server unreachable
  | { kind: 'limited' }

export const LIMITED = 'Too many changes at once. Try again in a minute.'
export const NEEDS_CONNECTION = 'Changes need a connection.'
export const ENDED =
  'This browser was signed out of your Claude or ChatGPT wallet.'
export const NOT_SAVED =
  "That change didn't reach your Claude or ChatGPT wallet. Try it again."

// Whether the synced wallet, read after a change's answer was lost, already
// has the change: the card added or gone, or the change making no
// difference when made again. A whole-wallet import isn't checked.
export function changeLanded(
  catalog: Catalog,
  before: Wallet | null,
  after: Wallet,
  op: WalletOp,
  today: string,
): boolean {
  const holds = (w: Wallet | null, id: string) =>
    w?.cards.some((c) => c.id === id) ?? false
  switch (op.tool) {
    case 'import_wallet':
      return false
    case 'restore_card': {
      const expected = applyLocally(catalog, before, op, today)
      if (!expected.ok) return false
      const restored = expected.wallet.cards.find(
        (c) => c.id === op.input.cardId,
      )
      const actual = after.cards.find((c) => c.id === op.input.cardId)
      return restored !== undefined && !differs(restored, actual)
    }
    case 'add_card':
      return holds(after, op.input.cardId) && !holds(before, op.input.cardId)
    case 'remove_card':
      return !holds(after, op.input.cardId) && holds(before, op.input.cardId)
    default: {
      const again = applyLocally(catalog, after, op, today)
      return again.ok && sameWallet(again.wallet, after)
    }
  }
}

type Fetch = (input: string, init: RequestInit) => Promise<Response>

// One /api request at a time: two that refresh the same expired token at
// once get two new refresh tokens, the second voiding the first, and the
// browser may keep the void one and be signed out at the next refresh.
let queue: Promise<unknown> = Promise.resolve()
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run)
  queue = next.catch(() => undefined)
  return next
}

// Reads the synced wallet (no op) or makes one change.
export function syncRequest(
  op: WalletOp | null,
  send: Fetch = (input, init) => fetch(input, init),
  day = localToday(),
): Promise<SyncResult> {
  return inTurn(() => request(op, send, day))
}

async function request(
  op: WalletOp | null,
  send: Fetch,
  day: string,
): Promise<SyncResult> {
  let response: Response
  try {
    const change = op && {
      ...op,
      day,
      ...(op.tool === 'add_card' && op.input.bonus
        ? { supportsRestoreCard: true }
        : {}),
    }
    response = await send('/api/wallet', {
      method: op ? 'POST' : 'GET',
      headers: {
        [SYNC_HEADER]: '1',
        ...(op ? { 'content-type': 'application/json' } : {}),
      },
      credentials: 'same-origin',
      cache: 'no-store',
      ...(change ? { body: JSON.stringify(change) } : {}),
    })
  } catch {
    return { kind: 'offline' }
  }
  if (response.status === 401) return { kind: 'ended' }
  if (response.status === 429) return { kind: 'limited' }
  const body = (await response.json().catch(() => null)) as {
    wallet?: unknown
    summary?: { codeChanged?: unknown }
    error?: unknown
  } | null
  if (response.status === 200) {
    const wallet = normalizeWallet(body?.wallet)
    if (wallet && hasFixedWelcomeCredit(wallet))
      return { kind: 'refused', error: FIXED_WELCOME_UNSUPPORTED }
    if (!wallet) return { kind: 'offline' }
    // Only a read says whether the code changed.
    if (op) return { kind: 'ok', wallet }
    const changed = body?.summary?.codeChanged
    return {
      kind: 'ok',
      wallet,
      codeChanged: typeof changed === 'string' ? changed : null,
    }
  }
  if (
    (response.status === 422 ||
      response.status === 400 ||
      response.status === 409) &&
    typeof body?.error === 'string'
  )
    return { kind: 'refused', error: body.error }
  return { kind: 'offline' }
}

// Asks for a new recovery code: where to go for it, on earnrate's sign-in
// page. The code is shown only there; nothing about it comes back here.
const SIGN_IN_PAGE = 'https://mcp.earnrate.dev/authorize?'
export function newCodePage(
  send: Fetch = (input, init) => fetch(input, init),
): Promise<
  { kind: 'go'; to: string } | { kind: 'ended' | 'limited' | 'offline' }
> {
  return inTurn(async () => {
    try {
      const res = await send('/api/new-code', {
        method: 'POST',
        headers: { [SYNC_HEADER]: '1' },
        credentials: 'same-origin',
        cache: 'no-store',
      })
      if (res.status === 401) return { kind: 'ended' }
      if (res.status === 429) return { kind: 'limited' }
      const { location: to } = (await res.json()) as { location?: unknown }
      return typeof to === 'string' && to.startsWith(SIGN_IN_PAGE)
        ? { kind: 'go', to }
        : { kind: 'offline' }
    } catch {
      return { kind: 'offline' }
    }
  })
}

// Signs this browser out; false when earnrate's server couldn't be reached.
export function disconnect(
  send: Fetch = (input, init) => fetch(input, init),
): Promise<boolean> {
  return inTurn(async () => {
    try {
      const res = await send('/api/disconnect', {
        method: 'POST',
        headers: { [SYNC_HEADER]: '1' },
        credentials: 'same-origin',
      })
      return res.status === 204
    } catch {
      return false
    }
  })
}
