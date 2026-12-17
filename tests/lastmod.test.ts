import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { localToday } from '../src/engine/periods.ts'
import {
  abroadContentDate,
  changeDates,
  entryDates,
} from '../scripts/lastmod.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()
const today = localToday()
const fileDate = changeDates(ROOT, ['data'], today)

test("each store, category and currency entry is dated no later than its file's last change", () => {
  const files: [string, string[]][] = [
    ['data/categories.yaml', catalog.categories.map((c) => c.id)],
    ['data/currencies.yaml', catalog.currencies.map((c) => c.id)],
    ['data/issuers.yaml', catalog.issuers.map((i) => i.id)],
    ['data/merchants/seed.yaml', catalog.merchants.seed.map((m) => m.id)],
    [
      'data/merchants/overrides.yaml',
      catalog.merchants.overrides.map((m) => m.id),
    ],
  ]
  for (const [file, ids] of files) {
    const dated = entryDates(ROOT, file, today)
    for (const id of ids) {
      const date = dated(id)
      expect(date, `${file} ${id}`).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(date && date <= fileDate(file), `${file} ${id}`).toBe(true)
    }
    expect(dated('no-such-entry')).toBeUndefined()
  }
})

test('Abroad follows its currency advice and brand restrictions independently of other wording and perks', ({
  onTestFinished,
}) => {
  const root = mkdtempSync(path.join(tmpdir(), 'earnrate-lastmod-'))
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true })
  })
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root })
  git('init', '-q', '-b', 'main')
  mkdirSync(path.join(root, 'data'))
  mkdirSync(path.join(root, 'src/engine'), { recursive: true })
  const write = (advice: string, brand: string, other: string) => {
    writeFileSync(
      path.join(root, 'src/engine/text.ts'),
      `export const LOCAL_CURRENCY =\n  '${advice}'\nexport const SAY_ABROAD = '${other}'\n`,
    )
    writeFileSync(
      path.join(root, 'data/perks.yaml'),
      `brand_only:\n  - currency: ${brand}\nus_only_credits:\n  - credit: ${other}\n`,
    )
  }
  const commit = (date: string) => {
    git('add', 'src/engine/text.ts', 'data/perks.yaml')
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        'commit',
        '--no-gpg-sign',
        '-qm',
        'Fixture',
      ],
      { cwd: root, env: { ...process.env, GIT_COMMITTER_DATE: date } },
    )
  }
  write('advice', 'brand\n  - currency: removed', 'first')
  commit('2026-01-01T12:00:00Z')
  const date = () => abroadContentDate(root, '2999-01-01')
  expect(date()).toBe('2026-01-01')
  write('advice', 'brand', 'first')
  expect(date()).toBe('2999-01-01')
  commit('2026-01-02T12:00:00Z')
  expect(date()).toBe('2026-01-02')
  write('advice', 'brand', 'second')
  expect(date()).toBe('2026-01-02')
  commit('2026-01-03T12:00:00Z')
  expect(date()).toBe('2026-01-02')
  write('changed', 'brand', 'second')
  expect(date()).toBe('2999-01-01')
  write('advice', 'changed', 'second')
  expect(date()).toBe('2999-01-01')
})
