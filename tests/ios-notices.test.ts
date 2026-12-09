import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadApplePoi, loadCatalog, loadPlaceWords } from '../src/data/load.ts'
import {
  arrival,
  notice,
  nudgeStop,
  useApplePoi,
  useCatalog,
  usePlaceWords,
  type NoticeLog,
} from '../ios/engine/entry.ts'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')
const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

beforeAll(async () => {
  const catalog = await loadCatalog()
  useCatalog(catalog)
  useApplePoi(await loadApplePoi(undefined, catalog))
  usePlaceWords(await loadPlaceWords(undefined, catalog))
})

describe('a notification the daily limit drops leaves no trace', () => {
  const day = '2026-12-08'
  const full = (): NoticeLog => {
    let log: NoticeLog | undefined
    for (let i = 0; i < 4; i++)
      log = notice({ log, today: day, kind: 'nudge' }).log
    return log as NoticeLog
  }

  test('a dropped nudge or note leaves the notice log as it was', () => {
    const log = full()
    for (const kind of ['nudge', 'note'] as const) {
      const dropped = notice({ log, today: day, kind })
      expect(dropped.send).toBe('drop')
      expect(dropped.log).toEqual(log)
    }
  })

  test('a store whose nudge was dropped nudges at the next arrival', () => {
    const now = Date.UTC(2026, 11, 8, 18)
    const wallet = { cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }] }
    const places = [
      {
        id: 'wf',
        query: 'Whole Foods Market',
        nudge: arrival({
          query: 'Whole Foods Market',
          kind: null,
          wallet,
          today: day,
        }),
      },
    ]
    const shown = nudgeStop({ places, now, day })
    expect(shown.show).toBe(true)
    // Dropped by the limit, the app keeps the log from before this stop.
    const hourLater = now + 60 * 60 * 1000
    const kept = nudgeStop({ places, now: hourLater, day, log: null })
    expect(kept.show).toBe(true)
    // Had it been saved, the store would have stayed quiet.
    const saved = nudgeStop({ places, now: hourLater, day, log: shown.log })
    expect(saved.quiet).toBe('recent')
  })

  test('the app saves a store nudge log only once the limit lets it post', async () => {
    const source = await swift('StoreNudges.swift')
    const decide = source.slice(source.indexOf('private func decide('))
    const ask = decide.indexOf('await Notices.ask(.nudge) == .now')
    expect(ask).toBeGreaterThan(0)
    const after = decide.slice(ask)
    expect(after.indexOf('keepLog()')).toBeLessThan(
      after.indexOf('await post('),
    )
    expect(decide.slice(0, ask).match(/keepLog\(\)/g)).toHaveLength(1)
    expect(decide.slice(0, ask)).toMatch(/else \{\s*keepLog\(\)\s*return/)
  })

  test('the app marks a store noted only once its better-card note posts', async () => {
    const source = await swift('ApplePayLog.swift')
    const note = source.slice(source.indexOf('private func noteBetter('))
    const body = note.slice(0, note.indexOf('\n    }\n'))
    expect(body).toMatch(
      /guard await post\([^)]*quiet: true\) else \{ return \}\s*saved\.noted\[key\] = \.now/,
    )
  })
})

describe('a store nudge for a card whose bonus categories are picked', () => {
  const today = '2026-12-08'
  const nudge = (query: string, picks: Record<string, string[]>) =>
    arrival({
      query,
      kind: null,
      wallet: {
        cards: [
          { id: 'usbank-cash-plus', chosen: { period: '2026-Q4', picks } },
          { id: 'citi-double-cash' },
        ],
      },
      today,
    })?.body

  test('names the pick that covers the store', () => {
    const picks = {
      'five-percent': ['department-stores', 'select-clothing-stores'],
      'two-percent': ['grocery-stores'],
    }
    expect(nudge("Macy's", picks)).toBe(
      'Use U.S. Bank Cash+: 5% back on department stores, one of your 2 picks this quarter.',
    )
    expect(nudge('Old Navy', picks)).toBe(
      'Use U.S. Bank Cash+: 5% back on select clothing stores, one of your 2 picks this quarter.',
    )
    expect(
      nudge('Uber', {
        'five-percent': ['electronics-stores', 'ground-transportation'],
      }),
    ).toBe(
      'Use U.S. Bank Cash+: 5% back on ground transportation, one of your 2 picks this quarter.',
    )
  })
})
