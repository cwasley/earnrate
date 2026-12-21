import { describe, expect, it } from 'vitest'
import { compareSources, type PageSnapshot } from './check.ts'
import type { Catalog } from '../schema/catalog.ts'
import { sourceDependencies } from './coverage.ts'
import {
  failedSources,
  formatRepeatFailures,
  updateWeeklyFailures,
  type FailedSources,
  type WeeklyPart,
} from './weekly.ts'

const shared = 'https://example.com/shared'
const other = 'https://example.com/other'
const single = 'https://example.com/single'
const sharedFiles = ['data/cards/example.yaml', 'data/ports.yaml']
const part = (day: string, failures: FailedSources = {}): WeeklyPart => ({
  day,
  failures,
})

describe('weekly failures', () => {
  it('lists a page that fails across issuer parts in successive weeks with all current dependencies', () => {
    const first = updateWeeklyFailures(
      [],
      [
        part('2026-12-14', {
          [shared]: ['data/ports.yaml'],
          [other]: ['data/cruise-lines.yaml'],
        }),
        part('2026-12-14'),
      ],
    )
    expect(first.repeat).toEqual({})
    const second = updateWeeklyFailures(first.history, [
      part('2026-12-21', { [single]: ['data/perks.yaml'] }),
      part('2026-12-21', { [shared]: sharedFiles }),
    ])
    expect(second.repeat).toEqual({ [shared]: sharedFiles })
    expect(formatRepeatFailures(second.repeat)).toContain(
      `- ${shared} — ${sharedFiles.join(', ')}`,
    )
  })

  it('replaces same-week results and clears a streak after a clean week', () => {
    const failing = { [shared]: sharedFiles }
    const first = updateWeeklyFailures(
      [],
      [part('2026-12-14', failing), part('2026-12-14')],
    )
    const retry = updateWeeklyFailures(first.history, [
      part('2026-12-16'),
      part('2026-12-16'),
    ])
    expect(retry.history).toHaveLength(1)
    expect(retry.repeat).toEqual({})
    const second = updateWeeklyFailures(retry.history, [
      part('2026-12-21', failing),
      part('2026-12-21'),
    ])
    expect(second.repeat).toEqual({})
  })

  it('rejects partial weeks and keeps newer history when older results arrive', () => {
    const first = updateWeeklyFailures(
      [],
      [part('2026-12-14'), part('2026-12-14')],
    )
    const second = updateWeeklyFailures(first.history, [
      part('2026-12-21'),
      part('2026-12-21'),
    ])
    expect(
      updateWeeklyFailures(second.history, [
        part('2026-12-07'),
        part('2026-12-07'),
      ]).history,
    ).toEqual(second.history)
    expect(() => updateWeeklyFailures([], [part('2026-12-21')])).toThrow(
      'both issuer parts',
    )
  })

  it('counts unread pages, plain-only pages and missing quotes after comparison', () => {
    const loads = [
      {
        innerText: 'A page with text',
        fullText: 'A page with text',
        pageData: '',
      },
    ]
    const pages = new Map<string, PageSnapshot>([
      [shared, { url: shared, ok: true, loads }],
      [other, { url: other, ok: false, reason: 'HTTP 403' }],
      [
        'https://example.com/faq',
        { url: 'https://example.com/faq', ok: true, loads, plain: true },
      ],
      [single, { url: single, ok: true, loads, plain: true }],
    ])
    const { report } = compareSources(
      { cards: [] } as unknown as Catalog,
      pages,
      { version: 1, pages: {} },
      '2026-12-21',
      undefined,
      [
        {
          id: 'ports',
          source_urls: [shared, other, single, 'https://example.com/faq'],
          evidence: [
            { url: single, rule: 'terms', quote: 'A page with text' },
            { url: shared + '#faq', rule: 'payment', quote: 'Missing terms' },
          ],
        },
      ],
    )
    const depends = sourceDependencies(
      new Map<string, unknown>([
        ['cards/example.yaml', { source_urls: [shared] }],
        [
          'ports.yaml',
          [{ evidence: [{ url: shared + '#faq', quote: 'Missing terms' }] }],
        ],
        ['cruise-lines.yaml', [{ source_urls: [other, single] }]],
      ]),
    )
    expect(failedSources(report, depends)).toEqual({
      [shared]: sharedFiles,
      [other]: ['data/cruise-lines.yaml'],
      [single]: ['data/cruise-lines.yaml'],
    })
  })
})
