// Announcements the iPhone app posts as local notifications
// (`site/app-news.yaml`, sent as `news` in catalog-version.json). Node-free:
// the app's engine reads them.
import { z } from 'zod'
import { daysBetween } from '../engine/periods.ts'
import { IsoDate, KebabId } from './common.ts'

// Past about this many characters a notification's title is cut on the
// smallest iPhone at the default text size (REMINDER_TITLE_ROOM).
export const NEWS_TITLE_ROOM = 30
export const NEWS_BODY_ROOM = 120
export const NEWS_LONGEST_DAYS = 30
// At most this many announcements start in any NEWS_LONGEST_DAYS days.
export const NEWS_AT_MOST = 2

const NewsId = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(-[a-z0-9]+)*$/,
    'expected an id like 2026-12-20-new-card',
  )

// An earnrate.dev path, never another site's address.
const SitePath = z
  .string()
  .regex(/^\/(?!\/)\S*$/, 'expected an earnrate.dev path like /abroad')
  .refine(
    (p) => !/[?#\\]|%2e|%2f|%5c/i.test(p) && !p.split('/').includes('..'),
    'a path takes no .., encoded dot or slash, backslash, query or fragment',
  )

export const NewsEntrySchema = z.strictObject({
  id: NewsId,
  title: z.string().min(1),
  body: z.string().min(1),
  starts: IsoDate,
  ends: IsoDate,
  card: KebabId.optional(),
  path: SitePath.optional(),
  // Checked on the phone against the card ids it already stores.
  for: z
    .strictObject({
      holds: z.array(KebabId).min(1).optional(),
      lacks: z.array(KebabId).min(1).optional(),
    })
    .optional(),
})
export type NewsEntry = z.infer<typeof NewsEntrySchema>

export const AppNewsSchema = z.array(NewsEntrySchema)
export type AppNews = z.infer<typeof AppNewsSchema>

// What the build checks a sent entry against.
export type NewsKnown = {
  cards: ReadonlySet<string>
  // Every id in the card data with a separator in it.
  ids: ReadonlySet<string>
  hasPath: (path: string) => boolean
}

// Every `id` in a value with a separator in it (a one-word id reads as a
// word, "uber").
export function idsIn(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) idsIn(v, out)
  else if (value !== null && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) {
      if (k === 'id' && typeof v === 'string' && /[-_.]/.test(v)) out.add(v)
      idsIn(v, out)
    }
  return out
}

const DASH = '[-\\u2010-\\u2014]'
const MINUS = new RegExp(
  `[−﹣－⁻]|\\$\\s?${DASH}\\d|(?<![\\p{L}\\p{N}%])${DASH}\\$?\\d|(?<=[^\\p{N}%\\s]\\s+)${DASH}\\s+\\$?\\d`,
  'u',
)
const TOKEN = /(?<![\w/.#=:@-])[a-z0-9]+(?:[-_.][a-z0-9]+)+(?![\w/@-])/g

function textProblems(entry: NewsEntry, ids: ReadonlySet<string>): string[] {
  const out: string[] = []
  for (const field of ['title', 'body'] as const) {
    const text = entry[field]
    const at = `${entry.id} ${field}`
    if (MINUS.test(text)) out.push(`${at} has a minus sign: ${text}`)
    if (/apple/i.test(text)) out.push(`${at} says "apple": ${text}`)
    for (const m of text.matchAll(TOKEN))
      if (ids.has(m[0])) out.push(`${at} shows the raw id ${m[0]}: ${text}`)
  }
  return out
}

// The ones still to show on `today` (a local day) or later.
export const currentNews = (news: AppNews, today: string): AppNews =>
  news.filter((n) => n.ends >= today)

// Every rule a news file breaks. Entries are never deleted, so ids, lengths,
// windows and the pace hold for all of them; the card data and the site
// change, so cards, paths and ids in the text are checked only on the
// entries still sent (`currentNews`).
export function appNewsProblems(
  news: AppNews,
  known: NewsKnown,
  today: string,
): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const n of news) {
    if (seen.has(n.id)) out.push(`${n.id} is used twice; ids are never reused`)
    seen.add(n.id)
    if (n.title.length > NEWS_TITLE_ROOM)
      out.push(`${n.id} title is over ${String(NEWS_TITLE_ROOM)} characters`)
    if (n.body.length > NEWS_BODY_ROOM)
      out.push(`${n.id} body is over ${String(NEWS_BODY_ROOM)} characters`)
    if (n.ends < n.starts) out.push(`${n.id} ends before it starts`)
    else if (daysBetween(n.starts, n.ends) > NEWS_LONGEST_DAYS)
      out.push(
        `${n.id} runs more than ${String(NEWS_LONGEST_DAYS)} days from starts to ends`,
      )
    if (n.card !== undefined && n.path !== undefined)
      out.push(`${n.id} has both a card and a path; give one or neither`)
    if (
      n.for !== undefined &&
      n.for.holds === undefined &&
      n.for.lacks === undefined
    )
      out.push(`${n.id} has an empty for`)
    const both = (n.for?.holds ?? []).filter((c) => n.for?.lacks?.includes(c))
    if (both.length > 0)
      out.push(`${n.id} both holds and lacks ${both.join(', ')}`)
  }
  const starts = news.map((n) => n.starts).sort()
  for (let i = 0; i + NEWS_AT_MOST < starts.length; i++) {
    const first = starts[i] ?? ''
    const last = starts[i + NEWS_AT_MOST] ?? ''
    if (daysBetween(first, last) < NEWS_LONGEST_DAYS)
      out.push(
        `More than ${String(NEWS_AT_MOST)} announcements start in the ${String(NEWS_LONGEST_DAYS)} days from ${first}`,
      )
  }
  const ids = new Set([...known.ids, ...seen])
  for (const n of currentNews(news, today)) {
    for (const card of [
      n.card ?? [],
      n.for?.holds ?? [],
      n.for?.lacks ?? [],
    ].flat())
      if (!known.cards.has(card))
        out.push(`${n.id} names an unknown card ${card}`)
    if (n.path !== undefined && !known.hasPath(n.path))
      out.push(`${n.id} links to a page the site doesn't have: ${n.path}`)
    out.push(...textProblems(n, ids))
  }
  return out
}
