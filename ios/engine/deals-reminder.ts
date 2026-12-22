// The monthly reminder to share the banks' offers pages again: one local
// notification at 9 am, naming the banks only. Node-free, like the rest of
// the iPhone engine.
import { DEAL_CURRENT_DAYS } from '../../src/engine/deals.ts'
import { addDays } from '../../src/engine/periods.ts'
import { listed } from '../../src/engine/text.ts'
import {
  noticeLogOf,
  noticesOn,
  NOTICES_A_DAY,
  type NoticeLog,
} from './entry.ts'

export const DEALS_REMINDER_ID = 'deals-reminder'
export const DEALS_REMINDER_HOUR = 9
const IGNORED_MOST = 2

// What the app keeps between calls: days and a count, never a deal.
export type DealsReminderState = {
  shared: string // the last share, YYYY-MM-DD
  booked: string | null // set to arrive that morning
  sent: string | null // the last one that arrived since that share
  ignored: number // arrived since that share, or since the last tap
}

export type DealsReminder = {
  morning: { id: string; on: string; title: string; body: string } | null
  // Whether one still in Notification Center is still true.
  stands: boolean
  state: DealsReminderState | null
  log: NoticeLog
}

const dayOf = (v: unknown) =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null

function stateOf(raw: unknown): DealsReminderState | null {
  const state = (raw ?? {}) as Partial<
    Record<keyof DealsReminderState, unknown>
  >
  const shared = dayOf(state.shared)
  if (shared === null) return null
  return {
    shared,
    booked: dayOf(state.booked),
    sent: dayOf(state.sent),
    ignored: typeof state.ignored === 'number' ? state.ignored : 0,
  }
}

// The one reminder now set, in place of any before. The app removes its
// pending one, sets `morning`, and keeps `state` and `log`.
export function dealsReminder(request: {
  state?: unknown // the last call's `state`
  log?: unknown
  today: string
  hour: number // the local hour now
  on?: boolean // Remind me, and notifications allowed
  tapped?: boolean // one was tapped since the last call
  // The day of the last share, null when nothing is saved. Left out while
  // the deals can't be used: that isn't the same as having none.
  shared?: string | null | undefined
  banks?: string[] // the names of the banks shared
}): DealsReminder {
  const { today, shared, banks = [] } = request
  const on = request.on === true
  const before9 = request.hour < DEALS_REMINDER_HOUR
  const arrived = (day: string) => day < today || (day === today && !before9)

  const raw = noticeLogOf(request.log, today)
  // One that arrived today still counts toward today.
  const log = {
    ...raw,
    booked: raw.booked.filter(
      (b) => b.id !== DEALS_REMINDER_ID || arrived(b.day),
    ),
  }

  let state = stateOf(request.state)
  if (state?.booked != null)
    state = arrived(state.booked)
      ? {
          ...state,
          booked: null,
          sent: state.booked,
          ignored: state.ignored + 1,
        }
      : { ...state, booked: null }
  if (state !== null && (request.tapped === true || !on))
    state = { ...state, ignored: 0 }
  if (shared === null) state = null
  else if (shared !== undefined)
    state =
      state === null || shared > state.shared
        ? { shared, booked: null, sent: null, ignored: 0 }
        : { ...state, shared }

  const none = { morning: null, stands: state?.sent != null, state, log }
  if (
    state === null ||
    shared == null ||
    !on ||
    banks.length === 0 ||
    state.ignored >= IGNORED_MOST
  )
    return none

  const last = state.sent !== null && state.sent > shared ? state.sent : shared
  const due = addDays(last, DEAL_CURRENT_DAYS)
  let day = due > today ? due : today
  while (arrived(day) || noticesOn(log, day) >= NOTICES_A_DAY)
    day = addDays(day, 1)
  return {
    morning: {
      id: DEALS_REMINDER_ID,
      on: day,
      title: 'Time to update your deals',
      body: listed(banks),
    },
    stands: none.stands,
    state: { ...state, booked: day },
    log: { ...log, booked: [...log.booked, { id: DEALS_REMINDER_ID, day }] },
  }
}
