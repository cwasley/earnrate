import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  GUARD_PASSED,
  GUARDED_BUILDS,
  NO_PAGES_YET,
  PAGES_WAITING,
  shownDatesProblem,
} from '../scripts/shown-dates.ts'
import { loadCatalog } from '../src/data/load.ts'
import { newestFullRun, staleCheckedDates } from '../src/engine/checked.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import {
  checkedEvidence,
  quotesHash,
  type CheckedBy,
  type SourceStatus,
} from '../src/schema/checks.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()
const RUN = '2099-01-05'

const pass = (
  passed: string,
  evidence: Catalog['cards'][number]['evidence'],
  mode: 'full' | 'offers',
  by: CheckedBy = 'automatic',
) => ({ passed, hash: quotesHash({ evidence }, mode), by })

const statusOf = (c: Catalog, day = RUN): SourceStatus => ({
  version: 1,
  cards: Object.fromEntries(
    c.cards.map((card) => [
      card.id,
      {
        full: pass(day, checkedEvidence(c, card), 'full'),
        offers: pass(day, card.evidence, 'offers'),
      },
    ]),
  ),
})

describe('no shown date before the last weekly check', () => {
  test('every card passed the last run: nothing to report', () => {
    expect(shownDatesProblem({ ...catalog, checks: statusOf(catalog) })).toBe(
      null,
    )
  })

  test('without a status file there is no run to hold dates to', () => {
    const { checks: _, ...none } = catalog
    expect(shownDatesProblem(none)).toBe(null)
  })

  test('a card whose quotes changed after the run is named, with what to do', () => {
    const checks = statusOf(catalog)
    const edited = {
      ...catalog,
      checks,
      cards: catalog.cards.map((c) =>
        c.id === 'amex-gold'
          ? {
              ...c,
              evidence: c.evidence.map((e, i) =>
                i === 0 ? { ...e, quote: `${e.quote} (edited)` } : e,
              ),
            }
          : c,
      ),
    }
    const { run, stale } = staleCheckedDates(edited)
    expect(run).toBe(RUN)
    expect(stale.map((s) => s.id)).toEqual(['amex-gold'])
    const problem = shownDatesProblem(edited) ?? ''
    expect(problem).toContain(
      '1 card(s) would show a date before the last weekly source check (Jan 5, 2099):',
    )
    expect(problem).toContain('- amex-gold: checked ')
    expect(problem).toContain(
      '1 card(s) would show a date before the last weekly source check (Jan 5, 2099): amex-gold',
    )
    expect(problem).toContain("1. Re-read each card's pages in Chrome.")
    expect(problem).toContain(
      'gh workflow run hand-check.yml -f cards=amex-gold',
    )
    expect(problem).toContain('3. Once that run finishes, build again.')
    expect(problem).toContain(
      'Only to ship an urgent fix (a wrong rate, or an outage) while these cards are stale: EARNRATE_STALE_DATES=warn builds anyway and prints these cards as a warning.',
    )
  })

  test("a card the run couldn't read keeps an older date and is named; a hand check after the run clears it", () => {
    const checks = statusOf(catalog)
    const card = catalog.cards.find((c) => c.id === 'chase-sapphire-preferred')
    if (!card) throw new Error('no chase-sapphire-preferred')
    const older = (by: CheckedBy, day: string) => ({
      ...checks,
      cards: {
        ...checks.cards,
        [card.id]: {
          full: pass(day, checkedEvidence(catalog, card), 'full', by),
          offers: pass(day, card.evidence, 'offers', by),
        },
      },
    })
    expect(
      staleCheckedDates({
        ...catalog,
        checks: older('automatic', '2098-12-29'),
      }).stale,
    ).toEqual([
      { id: card.id, kind: 'card', day: '2098-12-29' },
      { id: card.id, kind: 'offer', day: '2098-12-29' },
    ])
    const hand = older('hand', '2099-01-07')
    expect(newestFullRun(hand)).toBe(RUN)
    expect(staleCheckedDates({ ...catalog, checks: hand }).stale).toEqual([])
  })

  test('an offer check after the run moves only the offer', () => {
    const checks = statusOf(catalog)
    const later = {
      ...checks,
      cards: Object.fromEntries(
        Object.entries(checks.cards).map(([id, c]) => [
          id,
          {
            ...c,
            ...(c.offers
              ? { offers: { ...c.offers, passed: '2099-01-08' } }
              : {}),
          },
        ]),
      ),
    }
    expect(newestFullRun(later)).toBe(RUN)
    expect(staleCheckedDates({ ...catalog, checks: later }).stale).toEqual([])
  })

  test('every build that fetches the check dates runs the guard, and CI only warns', async () => {
    const pkg = JSON.parse(
      await readFile(path.join(ROOT, 'package.json'), 'utf8'),
    ) as { scripts: Record<string, string> }
    const fetching = Object.entries(pkg.scripts)
      .filter(([, s]) => s.includes('scripts/fetch-checks.ts'))
      .map(([name]) => name)
      // Prints the week's pages; it builds nothing.
      .filter((name) => name !== 'check-todo')
    expect(fetching.length).toBeGreaterThan(0)
    for (const name of [...fetching, 'mcpb:pack'])
      expect(GUARDED_BUILDS.has(name), name).toBe(true)
    const mcpb = await readFile(
      path.join(ROOT, 'scripts', 'build-mcpb.ts'),
      'utf8',
    )
    expect(mcpb).toContain("'fetch-checks.ts'")
    const ci = await readFile(
      path.join(ROOT, '.github', 'workflows', 'ci.yml'),
      'utf8',
    )
    expect(ci).toMatch(/^env:\n {2}EARNRATE_STALE_DATES: warn$/m)
    expect(pkg.scripts['site:preview']).toMatch(
      /^EARNRATE_STALE_DATES=warn yarn site:build && /,
    )
    for (const name of ['site:deploy', 'remote:deploy', 'prepack', 'mcpb:pack'])
      expect(pkg.scripts[name], name).not.toContain('EARNRATE_STALE_DATES')
    expect(pkg.scripts['site:deploy']).toMatch(/^yarn site:build && /)
    expect(pkg.scripts['remote:deploy']).toMatch(/^yarn remote:build && /)
    for (const file of ['release.yml', 'check-sources.yml', 'check-offers.yml'])
      expect(
        await readFile(path.join(ROOT, '.github', 'workflows', file), 'utf8'),
        file,
      ).not.toContain('EARNRATE_STALE_DATES')
  })

  test('a build with EARNRATE_CHECKS naming a file still runs the guard; an empty one says it skipped it', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-shown-'))
    try {
      const checks = statusOf(catalog)
      const card = catalog.cards.find((c) => c.id === 'amex-gold')
      if (!card) throw new Error('no amex-gold')
      const file = path.join(dir, 'sources.json')
      await writeFile(
        file,
        JSON.stringify({
          ...checks,
          cards: {
            ...checks.cards,
            [card.id]: {
              full: pass('2098-12-29', checkedEvidence(catalog, card), 'full'),
            },
          },
        }),
      )
      const build = (env: Record<string, string>) => {
        const { EARNRATE_STALE_DATES: _, ...outer } = process.env
        return spawnSync(
          process.execPath,
          [path.join(ROOT, 'scripts', 'fetch-checks.ts')],
          {
            cwd: ROOT,
            encoding: 'utf8',
            env: { ...outer, npm_lifecycle_event: 'site:build', ...env },
          },
        )
      }
      const strict = build({ EARNRATE_CHECKS: file })
      expect(strict.status).toBe(1)
      expect(strict.stderr).toContain('- amex-gold: checked Dec 29, 2098')
      const warned = build({
        EARNRATE_CHECKS: file,
        EARNRATE_STALE_DATES: 'warn',
      })
      expect(warned.status).toBe(0)
      expect(warned.stderr).toContain(
        '!!! EARNRATE_STALE_DATES=warn: building with dates older than the last weekly source check !!!',
      )
      expect(warned.stderr).toContain('- amex-gold: checked Dec 29, 2098')
      const clean = path.join(dir, 'clean.json')
      await writeFile(clean, JSON.stringify(checks))
      const noPages = build({ EARNRATE_CHECKS: clean })
      expect(noPages.status).toBe(0)
      expect(noPages.stderr).toContain(NO_PAGES_YET)
      await writeFile(
        path.join(dir, 'pages.json'),
        JSON.stringify({
          version: 1,
          pages: {
            'https://example.com/': {
              passed: '2099-01-05',
              way: 'automatic',
              hash: '0'.repeat(16),
            },
          },
        }),
      )
      const waiting = build({ EARNRATE_CHECKS: clean })
      expect(waiting.status).toBe(0)
      expect(waiting.stderr).toContain(PAGES_WAITING)
      expect(waiting.stdout).toContain(GUARD_PASSED)
      await writeFile(
        path.join(dir, 'pages.json'),
        JSON.stringify({
          version: 1,
          pages: {
            'https://example.com/': {
              passed: '2099-01-05',
              way: 'automatic',
              hash: '0'.repeat(16),
            },
          },
          waiting: {
            'https://www.thankyou.com/pointsTransparency.htm': '2020-01-06',
          },
        }),
      )
      const pages = build({ EARNRATE_CHECKS: clean })
      expect(pages.status).toBe(1)
      expect(pages.stderr).toContain(
        'page(s) the data cites have no passing check in the last 7 days:',
      )
      const none = build({ EARNRATE_CHECKS: '' })
      expect(none.status).toBe(0)
      expect(none.stdout).toContain('the stale-date check is skipped')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
