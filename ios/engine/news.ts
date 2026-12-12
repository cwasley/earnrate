// Announcements: the `news` list in catalog-version.json, posted as local
// notifications at 9 am. Picked on the phone from the list it downloaded,
// its own saved card ids and its own records; nothing is sent anywhere.
// Node-free, like the rest of the iPhone engine.
import { addDays } from '../../src/engine/periods.ts'
import { NewsEntrySchema, type NewsEntry } from '../../src/schema/app-news.ts'
import {
  noticeLogOf,
  noticesOn,
  NOTICES_A_DAY,
  type NoticeLog,
} from './entry.ts'

// The reminders' hour (`ReminderSchedule.hour`): an announcement arrives
// at 9:00 on its morning, never at the moment the list is read.
export const NEWS_HOUR = 9
export const NEWS_PREFIX = 'news.'
const SITE = 'https://earnrate.dev'

export type NewsMorning = {
  id: string // the notification's identifier: `news.` and the entry's id
  on: string // YYYY-MM-DD, at NEWS_HOUR
  title: string
  body: string
  card: string | null // a card id to open
  // The page to open: the card's page on the site, for a card the phone's
  // data doesn't have yet, or the entry's earnrate.dev path.
  url: string | null
}

// What the app keeps between calls, readable after the first unlock: the
// announcements set to arrive and the ones that have. A sent one keeps the
// latest `ends` seen for it and is forgotten a year after that, so an entry
// whose `ends` moves later, or that is listed again, is never sent twice.
export type NewsState = {
  booked: { id: string; day: string; ends: string }[]
  sent: { id: string; ends: string }[]
}

const isDay = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

const yearAfter = (day: string) =>
  String(Number(day.slice(0, 4)) + 1) + day.slice(4)

function newsStateOf(raw: unknown): NewsState {
  const state = (raw ?? {}) as Partial<Record<keyof NewsState, unknown>>
  const list = (v: unknown) =>
    Array.isArray(v)
      ? v.filter(
          (x): x is Record<string, unknown> =>
            typeof x === 'object' && x !== null,
        )
      : []
  return {
    booked: list(state.booked).flatMap((b) =>
      typeof b.id === 'string' && isDay(b.day) && isDay(b.ends)
        ? [{ id: b.id, day: b.day, ends: b.ends }]
        : [],
    ),
    sent: list(state.sent).flatMap((s) =>
      typeof s.id === 'string' && isDay(s.ends)
        ? [{ id: s.id, ends: s.ends }]
        : [],
    ),
  }
}

// Each entry on its own: one that doesn't parse is left out, the rest stay.
// The first entry with an id wins.
export function newsEntries(raw: unknown): NewsEntry[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  return raw.flatMap((x) => {
    const parsed = NewsEntrySchema.safeParse(x)
    if (
      !parsed.success ||
      parsed.data.starts > parsed.data.ends ||
      (parsed.data.card !== undefined && parsed.data.path !== undefined) ||
      seen.has(parsed.data.id)
    )
      return []
    seen.add(parsed.data.id)
    return [parsed.data]
  })
}

// `holds`: any of these saved; `lacks`: none of them saved.
const matches = (entry: NewsEntry, cards: ReadonlySet<string>) =>
  (entry.for?.holds?.some((id) => cards.has(id)) ?? true) &&
  !(entry.for?.lacks?.some((id) => cards.has(id)) ?? false)

function morningOf(entry: NewsEntry, day: string): NewsMorning {
  const card = entry.card ?? null
  return {
    id: NEWS_PREFIX + entry.id,
    on: day,
    title: entry.title,
    body: entry.body,
    card,
    url:
      entry.path !== undefined
        ? SITE + entry.path
        : card === null
          ? null
          : `${SITE}/cards/${card}`,
  }
}

// The announcement mornings now set on the phone, in place of those booked
// before. Run after each download of the list (a 304 included) and after
// the reminders are set again, so an announcement gives up its morning to
// a reminder. `hour` is the local hour now: today's 9:00 is open only
// before it, and a booking for today is taken to have arrived after it.
// The app removes its pending `news.` notifications, sets `mornings` in
// their place, and keeps `state` and `log`.
export function newsMornings(request: {
  news?: unknown // the `news` list as downloaded
  state?: unknown // the last call's `state`
  log?: unknown
  today: string
  hour: number
  cards?: string[] // the saved card ids
  on?: boolean // the switch; off unless set
}): { mornings: NewsMorning[]; state: NewsState; log: NoticeLog } {
  const { today } = request
  const before9 = typeof request.hour === 'number' && request.hour < NEWS_HOUR
  const arrived = (day: string) => day < today || (day === today && !before9)
  const state = newsStateOf(request.state)
  const entries = newsEntries(request.news)
  const listed = new Map(entries.map((e) => [e.id, e.ends]))
  const latest = new Map<string, string>()
  for (const s of [
    ...state.sent,
    ...state.booked
      .filter((b) => arrived(b.day))
      .map((b) => ({ id: b.id, ends: b.ends })),
  ]) {
    const ends = [latest.get(s.id), listed.get(s.id)].reduce<string>(
      (a, b) => (b !== undefined && b > a ? b : a),
      s.ends,
    )
    latest.set(s.id, ends)
  }
  const sent = [...latest]
    .map(([id, ends]) => ({ id, ends }))
    .filter((s) => yearAfter(s.ends) >= today)
  const done = new Set(sent.map((s) => s.id))
  const raw = noticeLogOf(request.log, today)
  let log: NoticeLog = {
    ...raw,
    booked: raw.booked.filter(
      (b) => !b.id.startsWith(NEWS_PREFIX) || arrived(b.day),
    ),
  }
  const cards = new Set(request.cards ?? [])
  const due =
    request.on === true
      ? entries
          .filter(
            (e) => e.ends >= today && !done.has(e.id) && matches(e, cards),
          )
          .sort(
            (a, b) =>
              a.ends.localeCompare(b.ends) ||
              a.starts.localeCompare(b.starts) ||
              a.id.localeCompare(b.id),
          )
      : []
  const free = (day: string) =>
    (day > today || before9) &&
    !log.booked.some(
      (b) =>
        b.day === day && (b.reminder === true || b.id.startsWith(NEWS_PREFIX)),
    ) &&
    noticesOn(log, day) < NOTICES_A_DAY
  const mornings: NewsMorning[] = []
  const booked: NewsState['booked'] = []
  for (const entry of due) {
    let day = entry.starts > today ? entry.starts : today
    while (day <= entry.ends && !free(day)) day = addDays(day, 1)
    if (day > entry.ends) continue
    const morning = morningOf(entry, day)
    mornings.push(morning)
    booked.push({ id: entry.id, day, ends: entry.ends })
    log = { ...log, booked: [...log.booked, { id: morning.id, day }] }
  }
  return { mornings, state: { booked, sent }, log }
}
