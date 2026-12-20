import { dayOne, enrollmentReview } from '../../src/engine/day-one.ts'
import { listed, wholeDollars } from '../../src/engine/text.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'

// A card saved from the regular Add cards picker on this phone, with the
// wallet's `added` day at that save. Kept by the app outside the wallet.
export type LocalAdd = { cardId: string; added: string }

export type SetupReview = {
  // Ends with its day: the app forgets arrived ids by it.
  id: string
  cardId: string
  on: string
  ids: string[]
  card: string
  body: string
}

export const SETUP_TITLE = 'Check your card setup'

const CHECK: Record<string, string> = {
  Enroll: 'Check enrollment',
  Activate: 'Check activation',
}

// Each picker-added card's next setup review through `through`: the day
// after it was added, then for yearly credits still unanswered the same day
// each year. Never a day already past, and never one that arrived.
export function setupReviews(
  catalog: Catalog,
  wallet: Wallet | null,
  request: {
    adds: readonly LocalAdd[]
    today: string
    through: string
    sent?: readonly string[]
    // False when only the trip's reminder is on.
    deadlines?: boolean
    cardName: (id: string) => string
  },
): SetupReview[] {
  if (!wallet || request.deadlines === false) return []
  const sent = new Set(request.sent ?? [])
  const seen = new Set<string>()
  const reviews: SetupReview[] = []
  for (const add of request.adds) {
    if (seen.has(add.cardId)) continue
    const review = enrollmentReview(catalog, wallet, add.cardId, {
      pickerAdded: add.added,
      today: request.today,
      through: request.through,
    })
    if (!review) continue
    seen.add(add.cardId)
    const id = `enroll-${add.cardId}-${review.date}`
    if (sent.has(id)) continue
    const names = dayOne(catalog, wallet, add.cardId, review.date)
      .tiles.filter((t) => review.ids.includes(t.id))
      .map((t) => t.name)
    const [only] = names
    const what =
      names.length === 1 && only !== undefined
        ? `${only}${review.yearly > 0 ? ',' : ''}`
        : `${String(review.ids.length)} credits`
    const worth =
      review.yearly > 0
        ? ` worth up to ${wholeDollars(review.yearly)} a year`
        : ''
    reviews.push({
      id,
      cardId: add.cardId,
      on: review.date,
      ids: review.ids,
      card: request.cardName(add.cardId),
      body: `${CHECK[review.action] ?? 'Check setup'} for ${what}${worth}.`,
    })
  }
  return reviews.sort(
    (a, b) => a.on.localeCompare(b.on) || a.id.localeCompare(b.id),
  )
}

type MorningLike = {
  id: string
  on: string
  items: string[]
  title: string
  card: string | null
  body: string
  cardId: string | null
  focus: unknown
  opens: unknown
}

export type SetupMorning = {
  id: string
  on: string
  items: string[]
  title: string
  card: string | null
  body: string
  cardId: string | null
  focus: null
  opens: 'day-one' | 'todo'
}

// `Reminders.swift` books each morning under this prefix and its id.
const BOOKED = 'reminder.'

export type NoticeBookings = {
  day: string | null
  sent: number
  booked: readonly { id: string; day: string }[]
}

// One setup line per morning, added after deadlines and the trip are
// grouped. Deadlines keep the items first: setup takes only `room` that's
// left. A morning of setup alone needs a free notification that day.
export function withSetup<M extends MorningLike>(
  mornings: readonly M[],
  reviews: readonly SetupReview[],
  options: { room: number; perDay: number; log?: NoticeBookings | null },
): (M | SetupMorning)[] {
  const log = options.log
  const used = (on: string) =>
    log
      ? log.booked.filter((b) => b.day === on && b.id !== `${BOOKED}day-${on}`)
          .length + (log.day === on ? log.sent : 0)
      : 0
  const taken = reviews
    .filter(
      (r) => mornings.some((m) => m.on === r.on) || used(r.on) < options.perDay,
    )
    .slice(0, Math.max(0, options.room))
  const days = [...new Set(taken.map((r) => r.on))]
  const added: SetupMorning[] = []
  const result: (M | SetupMorning)[] = [...mornings]
  for (const on of days) {
    const due = taken.filter((r) => r.on === on)
    const [first] = due
    if (!first) continue
    const many = due.length > 1
    const line = many
      ? `Check setup on ${String(due.length)} cards: ${listed(due.map((r) => r.card))}.`
      : `${first.card} · ${first.body}`
    const index = result.findIndex((m) => m.on === on)
    const same = result[index]
    if (same) {
      const trip = same.opens === 'trip'
      result[index] = {
        ...same,
        items: [...same.items, ...due.map((r) => r.id)],
        body: `${same.body}\n${line}`,
        cardId: trip ? same.cardId : null,
        focus: trip ? same.focus : null,
        opens: trip ? same.opens : 'todo',
      } as M
      continue
    }
    added.push({
      id: `day-${on}`,
      on,
      items: due.map((r) => r.id),
      title: SETUP_TITLE,
      card: many ? null : first.card,
      body: many ? line : first.body,
      cardId: many ? null : first.cardId,
      focus: null,
      opens: many ? 'todo' : 'day-one',
    })
  }
  return [...result, ...added].sort((a, b) => a.on.localeCompare(b.on))
}
