import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { EVENTS } from '../site/events.ts'
import { beatLink, beatOf, scoreToBeatText } from '../site/rate/beat.ts'
import { reportSource, type Saved } from '../site/rate/source.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')

describe('beat my score', () => {
  test('#88 parses to 88, and anything else to nothing', () => {
    expect(beatOf('#88')).toBe(88)
    expect(beatOf('#0')).toBe(0)
    expect(beatOf('#100')).toBe(100)
    expect(beatOf('88')).toBe(88)
    for (const bad of [
      '',
      '#',
      '#w=1/abc',
      '#88&w=1/abc',
      '#101',
      '#-1',
      '#abc',
      '#08',
      '#88.5',
      '#1e2',
      '# 88',
      '#88 ',
    ])
      expect(beatOf(bad), bad).toBeNull()
  })

  test('the link it hands out is /rate with the score after the #', () => {
    expect(beatLink(88)).toBe('https://earnrate.dev/rate#88')
    expect(beatOf(new URL(beatLink(88)).hash)).toBe(88)
    expect(scoreToBeatText(88)).toBe('Score to beat: 88')
  })

  test('opening #88 reads your own storage exactly as /rate does', () => {
    const saved: Saved = {
      wallet: {
        valuations: {},
        memberships: [],
        cards: [{ id: 'amex-gold', cap_usage: {}, activated: [] }],
      },
      rows: null,
    }
    let reads = 0
    const readSaved = () => {
      reads++
      return saved
    }
    const plain = reportSource(catalog, '', readSaved)
    const beat = reportSource(catalog, '#88', readSaved)
    expect(reads).toBe(2)
    expect(beat).toEqual(plain)
    expect(beat.kind).toBe('own')
    expect(
      reportSource(catalog, '#88', () => ({ wallet: null, rows: null })),
    ).toEqual({ kind: 'pick', rows: null })
  })

  test('#88 never leaves the browser: nothing fetched or stored, and counted by name only', () => {
    const beat = read('site/rate/beat.ts')
    expect(beat).not.toMatch(
      /fetch|sendBeacon|XMLHttpRequest|localStorage|sessionStorage|track/,
    )
    const rate = read('site/rate/Rate.tsx')
    const calls = [...rate.matchAll(/\btrack\(([^)]*)\)/g)].map((m) => m[1])
    expect(calls).toContain("'score-beat-opened'")
    expect(calls).toContain("'score-beat-share'")
    for (const arg of calls) expect(arg).toMatch(/^'[a-z-]+'$/)
    expect(EVENTS).toContain('score-beat-opened')
    expect(EVENTS).toContain('score-beat-share')
    expect(rate).not.toMatch(/fetch\(/)
  })
})
