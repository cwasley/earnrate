import { z } from 'zod'
import type { SourcesReport } from './check.ts'
import { pageKey } from './text.ts'

const Day = z.iso.date()
const FailedSourcesSchema = z.record(z.string(), z.array(z.string()))
export type FailedSources = z.infer<typeof FailedSourcesSchema>

export const WeeklyPartSchema = z.strictObject({
  day: Day,
  failures: FailedSourcesSchema,
})
export type WeeklyPart = z.infer<typeof WeeklyPartSchema>

export const WeeklyHistorySchema = z
  .array(
    z.strictObject({
      week: Day,
      urls: z.array(z.string()),
    }),
  )
  .max(2)
type WeeklyHistory = z.infer<typeof WeeklyHistorySchema>

export function failedSources(
  report: SourcesReport,
  dependencies: ReadonlyMap<string, ReadonlySet<string>>,
): FailedSources {
  // Pages opened by hand every week are in the to-do already (ways.ts).
  const byHand = new Set(
    report.unreachable.filter((p) => p.byHand).map((p) => p.url),
  )
  const urls = new Set([
    ...report.unreachable.map((page) => page.url),
    ...report.checkedQuotes
      .filter(
        (q) =>
          q.result === 'missing' ||
          q.result === 'unreachable' ||
          q.result === 'plain-html',
      )
      .map((q) => pageKey(q.url)),
  ])
  return Object.fromEntries(
    [...urls]
      .filter((url) => !byHand.has(url))
      .sort()
      .map((url) => [url, [...(dependencies.get(url) ?? [])].sort()]),
  )
}

export function monday(day: string): string {
  const date = new Date(day)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return date.toISOString().slice(0, 10)
}

export function updateWeeklyFailures(
  history: WeeklyHistory,
  parts: readonly WeeklyPart[],
): { history: WeeklyHistory; repeat: FailedSources } {
  const [first, second, ...extra] = parts
  if (!first || !second || extra.length > 0)
    throw new Error('Expected both issuer parts of the weekly check')
  const week = monday(first.day < second.day ? first.day : second.day)
  const failures = new Map<string, Set<string>>()
  for (const part of parts) {
    for (const [url, files] of Object.entries(part.failures)) {
      const dependents = failures.get(url) ?? new Set()
      for (const file of files) dependents.add(file)
      failures.set(url, dependents)
    }
  }
  const urls = [...failures.keys()].sort()
  const earlier = history.filter((entry) => entry.week !== week)
  const prior = new Set(earlier.find((entry) => entry.week < week)?.urls)
  return {
    history: [...earlier, { week, urls }]
      .sort((a, b) => b.week.localeCompare(a.week))
      .slice(0, 2),
    repeat: Object.fromEntries(
      urls
        .filter((url) => prior.has(url))
        .map((url) => [url, [...(failures.get(url) ?? [])].sort()]),
    ),
  }
}

export function formatRepeatFailures(repeat: FailedSources): string {
  const entries = Object.entries(repeat)
  if (entries.length === 0) return ''
  return [
    '## Needs a Chrome re-check',
    '',
    ...entries.map(([url, files]) => `- ${url} — ${files.join(', ')}`),
    '',
  ].join('\n')
}
