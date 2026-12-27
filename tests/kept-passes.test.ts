import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { GUARD_PASSED } from '../scripts/shown-dates.ts'
import { DATA_DIR, loadCatalog, loadChecks } from '../src/data/load.ts'
import {
  cardChecked,
  newestFullRun,
  offerChecked,
} from '../src/engine/checked.ts'
import type { Card } from '../src/schema/card.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import {
  ownPasses,
  quotesHash,
  SourceStatusSchema,
  type SourceStatus,
} from '../src/schema/checks.ts'
import { withPerkEvidence } from '../src/sources/check.ts'
import {
  applyResults,
  failing,
  formatPasses,
  formatStatus,
  handResults,
  type RunResults,
} from '../src/sources/status.ts'
import { ROOT } from './helpers.ts'

const ID = 'amex-gold'
const older = await loadCatalog()
const edit = (
  catalog: Catalog,
  change: (e: Card['evidence']) => Card['evidence'],
): Catalog => ({
  ...catalog,
  cards: catalog.cards.map((c) =>
    c.id === ID ? { ...c, evidence: change(c.evidence) } : c,
  ),
})
const added = (quote: string, rule = 'base') =>
  edit(older, (e) => [
    ...e,
    { rule, url: 'https://www.americanexpress.com/', quote },
  ])
const newer = added('A sentence added by a data release')

const cardOf = (catalog: Catalog, id = ID): Card => {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(`no ${id}`)
  return card
}
const NONE: SourceStatus = { version: 1, cards: {} }
const ids = new Set(older.cards.map((c) => c.id))

// A run that found every quote of these cards, on the quotes `catalog` has.
const passed = (
  catalog: Catalog,
  day: string,
  {
    by = 'hand',
    cards = [ID],
  }: { by?: 'hand' | 'automatic'; cards?: string[] } = {},
): RunResults => {
  const results = handResults(withPerkEvidence(catalog), cards, day)
  for (const c of results.cards)
    for (const r of [c.offers, c.full]) if (r) r.by = by
  return { ...results, run: by === 'hand' ? 'hand' : 'full' }
}
const after = (...runs: RunResults[]) =>
  runs.reduce((status, r) => applyResults(status, r, ids), NONE)

const shown = (catalog: Catalog, checks: SourceStatus) => {
  const dated = { ...catalog, checks: ownPasses(checks, catalog) }
  const card = cardOf(catalog)
  const { day, by } = cardChecked(card, dated)
  return { day, by, offer: offerChecked(card, dated).day }
}

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'earnrate-passes-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})
const save = (status: SourceStatus) => {
  const checks = path.join(dir, 'checks')
  mkdirSync(checks, { recursive: true })
  const file = path.join(checks, 'sources.json')
  writeFileSync(file, formatStatus(status))
  writeFileSync(path.join(checks, 'passes.json'), formatPasses(status))
  return file
}

describe('a commit finds the last pass of its own quotes', () => {
  const moved = after(
    passed(older, '2099-01-05', { by: 'automatic' }),
    passed(newer, '2099-01-07'),
  )

  test('main moves on: the older build keeps its day, the newer one shows the newer', async () => {
    const file = save(moved)
    const read = await loadChecks(file)
    if (!read) throw new Error('no status')
    expect(shown(older, read)).toEqual({
      day: '2099-01-05',
      by: 'automatic',
      offer: '2099-01-07',
    })
    expect(shown(newer, read)).toEqual({
      day: '2099-01-07',
      by: 'hand',
      offer: '2099-01-07',
    })
  })

  test('a build loads it with its data, holding no set but its own', async () => {
    const given = process.env.EARNRATE_CHECKS
    const runs = [1, 2, 3].map((n) =>
      passed(added(`Another sentence ${String(n)}`), `2099-01-0${String(n)}`),
    )
    save(
      after(...runs, passed(older, '2099-01-05'), passed(newer, '2099-01-07')),
    )
    try {
      delete process.env.EARNRATE_CHECKS
      symlinkSync(DATA_DIR, path.join(dir, 'data'))
      const built = await loadCatalog(`${path.join(dir, 'data')}/`)
      expect(cardChecked(cardOf(built), built).day).toBe('2099-01-05')
      expect(built.checks?.cards[ID]?.full?.passed).toBe('2099-01-07')
      expect(built.checks?.earlier?.[ID]?.full?.map((p) => p.passed)).toEqual([
        '2099-01-05',
      ])
    } finally {
      if (given === undefined) delete process.env.EARNRATE_CHECKS
      else process.env.EARNRATE_CHECKS = given
    }
  })

  test('the offer finds its own quotes too', () => {
    const offer = added('A new welcome offer', 'welcome_offer')
    const checks = after(
      passed(older, '2099-01-05'),
      passed(offer, '2099-01-07'),
    )
    expect(shown(older, checks).offer).toBe('2099-01-05')
    expect(shown(offer, checks).offer).toBe('2099-01-07')
  })

  test('quotes nobody checked show no check, whatever the card', () => {
    const checks = after(
      passed(older, '2099-01-05'),
      passed(newer, '2099-01-07'),
    )
    const unread = added('A sentence no check has read')
    expect(shown(unread, checks).by).toBe('review')
    const other = older.cards.find((c) => c.id !== ID)
    if (!other) throw new Error('one card')
    expect(cardChecked(other, { ...older, checks }).by).toBe('review')
  })

  test('main goes back to earlier quotes: their own day, until they pass again', () => {
    expect(shown(older, moved).day).toBe('2099-01-05')
    const again = applyResults(moved, passed(older, '2099-01-09'), ids)
    expect(shown(older, again).day).toBe('2099-01-09')
    expect(shown(newer, again).day).toBe('2099-01-07')
    expect(again.cards[ID]?.full?.passed).toBe('2099-01-09')
  })

  test('a run on the older quotes merged late is kept for them, and moves no date back', () => {
    const late = after(
      passed(newer, '2099-01-07'),
      passed(older, '2099-01-05', { by: 'automatic' }),
    )
    expect(shown(newer, late).day).toBe('2099-01-07')
    expect(shown(older, late).day).toBe('2099-01-05')
    expect(formatStatus(late)).toBe(formatStatus(moved))
    const stale = applyResults(late, passed(older, '2099-01-02'), ids)
    expect(shown(older, stale).day).toBe('2099-01-05')
  })

  test('the last four sets are kept, newest first', () => {
    const runs = [1, 2, 3, 4, 5].map((n) =>
      passed(added(`Sentence ${String(n)}`), `2099-01-0${String(n)}`),
    )
    const saved = JSON.parse(formatPasses(after(...runs))) as {
      cards: Record<string, { full: { passed: string }[] }>
    }
    expect(saved.cards[ID]?.full.map((p) => p.passed)).toEqual([
      '2099-01-05',
      '2099-01-04',
      '2099-01-03',
      '2099-01-02',
    ])
  })

  test('a card main drops stays on record for a commit that has it', async () => {
    const without = new Set([...ids].filter((id) => id !== ID))
    const dropped = applyResults(
      moved,
      passed(older, '2099-01-08', { cards: ['chase-sapphire-preferred'] }),
      without,
    )
    expect(dropped.cards[ID]).toBeUndefined()
    const read = await loadChecks(save(dropped))
    if (!read) throw new Error('no status')
    expect(read.cards[ID]).toBeUndefined()
    expect(shown(newer, read).day).toBe('2099-01-07')
    expect(shown(older, read).day).toBe('2099-01-05')
  })

  test("a hand check of the run's quotes counts after main moves on", () => {
    const run = passed(older, '2099-01-05', { by: 'automatic' })
    for (const c of run.cards) if (c.full) c.full.passed = false
    const checks = after(
      passed(older, '2099-01-05'),
      passed(newer, '2099-01-07'),
    )
    expect(failing(run, checks)).toEqual([])
    expect(failing(run, after(passed(newer, '2099-01-07')))).toHaveLength(1)
  })
})

describe('the files', () => {
  test('sources.json keeps the shape older commits parse', () => {
    const status = after(
      passed(older, '2099-01-05'),
      passed(newer, '2099-01-07'),
    )
    const parsed = SourceStatusSchema.parse(JSON.parse(formatStatus(status)))
    expect(Object.keys(parsed)).toEqual(['version', 'cards'])
    expect(parsed.cards[ID]?.full?.passed).toBe('2099-01-07')
  })

  test('sources.json alone reads as before, and a set only it has still counts', async () => {
    const file = save(after(passed(older, '2099-01-05')))
    writeFileSync(file, formatStatus(after(passed(newer, '2099-01-07'))))
    const both = await loadChecks(file)
    if (!both) throw new Error('no status')
    expect(shown(newer, both).day).toBe('2099-01-07')
    expect(shown(older, both).day).toBe('2099-01-05')
    rmSync(path.join(path.dirname(file), 'passes.json'))
    expect(await loadChecks(file)).toEqual(after(passed(newer, '2099-01-07')))
  })

  test.each(['', '{"version": 1, "cards": {', '{"version": 9}'])(
    'a damaged passes.json (%j) costs only the older sets',
    async (text) => {
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const file = save(after(passed(newer, '2099-01-07')))
      writeFileSync(path.join(path.dirname(file), 'passes.json'), text)
      expect(await loadChecks(file)).toEqual(after(passed(newer, '2099-01-07')))
      expect(warned).toHaveBeenCalledOnce()
      warned.mockRestore()
    },
  )
})

describe('the date guard', () => {
  const all = [...ids]
  const build = (file: string) => {
    const { EARNRATE_STALE_DATES: _, ...outer } = process.env
    return spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'fetch-checks.ts')],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env: {
          ...outer,
          npm_lifecycle_event: 'site:build',
          EARNRATE_CHECKS: file,
        },
      },
    )
  }

  test('lets an older commit build on its own pass, and still stops one older than the last weekly run', () => {
    const run = (day: string, catalog = older) =>
      passed(catalog, day, { by: 'automatic', cards: all })
    const ok = build(
      save(after(run('2099-01-05'), passed(newer, '2099-01-07'))),
    )
    expect(ok.stderr).not.toContain(ID)
    expect(ok.stdout).toContain(GUARD_PASSED)
    expect(ok.status).toBe(0)
    const stale = build(
      save(after(run('2099-01-05'), run('2099-01-12', newer))),
    )
    expect(stale.status).toBe(1)
    expect(stale.stderr).toContain(`- ${ID}: checked Jan 5, 2099`)
  })

  test("the last run's day is every card's, even when no card has its quotes", () => {
    const checks = after(
      passed(older, '2099-01-05', { by: 'automatic' }),
      passed(newer, '2099-01-12', { by: 'automatic' }),
    )
    expect(newestFullRun(ownPasses(checks, older))).toBe('2099-01-12')
  })
})

test('the push merges into both files, again after losing a race', () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    )
  const origin = path.join(dir, 'origin.git')
  const seed = path.join(dir, 'seed')
  const work = path.join(dir, 'work')
  const bin = path.join(dir, 'bin')
  for (const d of [seed, work, bin]) mkdirSync(d)
  git(dir, 'init', '-q', '--bare', origin)
  const commit = (message: string) => {
    git(seed, 'add', 'checks/sources.json', 'checks/passes.json')
    git(seed, 'commit', '-qm', message)
  }
  const write = (status: SourceStatus) => {
    mkdirSync(path.join(seed, 'checks'), { recursive: true })
    writeFileSync(path.join(seed, 'checks/sources.json'), formatStatus(status))
    writeFileSync(path.join(seed, 'checks/passes.json'), formatPasses(status))
  }
  git(seed, 'init', '-q', '-b', 'source-checks')
  git(seed, 'remote', 'add', 'origin', origin)
  const third = added('A sentence the other run saw')
  const first = after(passed(older, '2099-01-05'))
  write(first)
  commit('first')
  git(seed, 'push', '-q', 'origin', 'source-checks')
  write(applyResults(first, passed(third, '2099-01-06'), ids))
  commit('the other run')

  git(work, 'init', '-q')
  git(work, 'remote', 'add', 'origin', origin)
  git(work, 'commit', '-q', '--allow-empty', '-m', 'main')
  const script = (name: string, body: string) => {
    writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`)
    chmodSync(path.join(bin, name), 0o755)
  }
  script('sleep', 'exit 0')
  script(
    'yarn',
    `shift 2
"${process.execPath}" "${ROOT}/src/sources/bin.ts" "$@" || exit 1
[ -f "${dir}/raced" ] && exit 0
touch "${dir}/raced"
git -C "${seed}" push -q origin source-checks`,
  )
  const results = path.join(dir, 'results.json')
  writeFileSync(results, JSON.stringify(passed(newer, '2099-01-07')))
  const push = spawnSync(
    'sh',
    [path.join(ROOT, 'scripts/push-source-checks.sh'), results, 'test'],
    {
      cwd: work,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        GITHUB_TOKEN: 'none',
        EARNRATE_CHECKS: '',
      },
    },
  )
  expect(push.stderr).toContain('rejected')
  expect(push.status).toBe(0)
  const saved = (file: string) =>
    JSON.parse(git(origin, 'show', `source-checks:checks/${file}`)) as {
      cards: Record<string, Record<'full', unknown>>
    }
  const hash = (catalog: Catalog) =>
    quotesHash(cardOf(withPerkEvidence(catalog)), 'full')
  expect(saved('sources.json').cards[ID]?.full).toMatchObject({
    passed: '2099-01-07',
    hash: hash(newer),
  })
  expect(saved('passes.json').cards[ID]?.full).toEqual([
    { passed: '2099-01-07', hash: hash(newer), by: 'hand' },
    { passed: '2099-01-06', hash: hash(third), by: 'hand' },
    { passed: '2099-01-05', hash: hash(older), by: 'hand' },
  ])
  expect(existsSync(path.join(work, '.source-checks'))).toBe(false)
}, 60_000)

test('the package and the desktop bundle carry the earlier passes', () => {
  const pkg = JSON.parse(
    readFileSync(path.join(ROOT, 'package.json'), 'utf8'),
  ) as { files: string[] }
  expect(pkg.files).toContain('checks/passes.json')
  expect(
    readFileSync(path.join(ROOT, 'scripts/build-mcpb.ts'), 'utf8'),
  ).toContain("'passes.json'")
})
