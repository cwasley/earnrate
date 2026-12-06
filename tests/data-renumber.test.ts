import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { renumber, type ReleaseFiles } from '../scripts/data-renumber.ts'
import { ROOT } from './helpers.ts'

const LOG_TOP = `# Data changelog

Every change to card rules.
`
const YAML_TOP = `# Every change to data/, structured, newest release first.
`

type Release = { version: string; date?: string; prose: string }

const section = (r: Release) => `## ${r.version}\n\n${r.prose}\n`
const block = (r: Release) =>
  `- version: '${r.version}'\n  date: ${r.date ?? r.version.slice(0, 10).replaceAll('.', '-')}\n  changes:\n    - cause: wording\n      card: amex-gold\n      summary: ${r.prose}\n`

// Releases newest first, as the files list them.
const files = (...releases: Release[]): ReleaseFiles => ({
  version: `${releases[0]?.version ?? ''}\n`,
  changelog: `${LOG_TOP}\n${releases.map(section).join('\n')}`,
  changes: `${YAML_TOP}\n${releases.map(block).join('\n')}`,
})

const r = (version: string, prose: string, date?: string): Release => ({
  version,
  prose,
  ...(date === undefined ? {} : { date }),
})

const older = [r('2026.12.05.1', 'Older one.'), r('2026.12.05', 'Oldest.')]

describe('renumbering a branch’s data release onto main’s', () => {
  test('the branch’s release goes on top with the next number, each side whole', () => {
    const base = files(...older)
    const ours = files(
      r('2026.12.05.3', 'Main’s second.'),
      r('2026.12.05.2', 'Main’s first.'),
      ...older,
    )
    const theirs = files(r('2026.12.05.2', 'The branch’s.'), ...older)
    const { files: out, renamed } = renumber(base, ours, theirs)
    expect(renamed).toEqual([['2026.12.05.2', '2026.12.05.4']])
    expect(out).toEqual(
      files(
        r('2026.12.05.4', 'The branch’s.'),
        r('2026.12.05.3', 'Main’s second.'),
        r('2026.12.05.2', 'Main’s first.'),
        ...older,
      ),
    )
  })

  test('several releases keep their order and number up from main’s newest', () => {
    const { files: out, renamed } = renumber(
      files(...older),
      files(r('2026.12.05.2', 'Main’s.'), ...older),
      files(
        r('2026.12.05.3', 'Second.'),
        r('2026.12.05.2', 'First.'),
        ...older,
      ),
    )
    expect(renamed).toEqual([
      ['2026.12.05.3', '2026.12.05.4'],
      ['2026.12.05.2', '2026.12.05.3'],
    ])
    expect(out.version).toBe('2026.12.05.4\n')
    expect(out.changelog).toBe(
      files(
        r('2026.12.05.4', 'Second.'),
        r('2026.12.05.3', 'First.'),
        r('2026.12.05.2', 'Main’s.'),
        ...older,
      ).changelog,
    )
  })

  test('a release from an earlier day takes main’s day, and its date with it', () => {
    const base = files(r('2026.12.04', 'Base.'))
    const { files: out } = renumber(
      base,
      files(r('2026.12.05', 'Main’s.'), r('2026.12.04', 'Base.')),
      files(r('2026.12.04.1', 'The branch’s.'), r('2026.12.04', 'Base.')),
    )
    expect(out).toEqual(
      files(
        r('2026.12.05.1', 'The branch’s.'),
        r('2026.12.05', 'Main’s.'),
        r('2026.12.04', 'Base.'),
      ),
    )
  })

  test('a release already newer than main’s keeps its number', () => {
    const { renamed, files: out } = renumber(
      files(...older),
      files(r('2026.12.05.2', 'Main’s.'), ...older),
      files(r('2026.12.06', 'Tomorrow’s.'), ...older),
    )
    expect(renamed).toEqual([['2026.12.06', '2026.12.06']])
    expect(out.version).toBe('2026.12.06\n')
  })

  test('a branch that edits an existing release, or whose two files disagree, is left to a person', () => {
    const base = files(...older)
    const ours = files(r('2026.12.05.2', 'Main’s.'), ...older)
    expect(() =>
      renumber(
        base,
        ours,
        files(
          r('2026.12.05.2', 'New.'),
          r('2026.12.05.1', 'Edited.'),
          r('2026.12.05', 'Oldest.'),
        ),
      ),
    ).toThrow(/edited the existing release 2026.12.05.1/)
    const theirs = files(r('2026.12.05.2', 'New.'), ...older)
    expect(() =>
      renumber(base, ours, { ...theirs, changes: base.changes }),
    ).toThrow(/new releases differ/)
    expect(() => renumber(base, ours, base)).toThrow(/adds no data release/)
  })

  test('after a conflicted squash merge, it resolves and stages the three files', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'earnrate-renumber-'))
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
        { cwd: dir, encoding: 'utf8' },
      )
    const put = (f: ReleaseFiles) => {
      mkdirSync(path.join(dir, 'data'), { recursive: true })
      writeFileSync(path.join(dir, 'data/VERSION'), f.version)
      writeFileSync(path.join(dir, 'data/CHANGELOG.md'), f.changelog)
      writeFileSync(path.join(dir, 'data/changes.yaml'), f.changes)
      git('add', 'data')
    }
    git('init', '-q', '-b', 'main')
    put(files(...older))
    git('commit', '-qm', 'base')
    git('checkout', '-qb', 'branch')
    put(files(r('2026.12.05.2', 'The branch’s.'), ...older))
    git('commit', '-qm', 'branch')
    git('checkout', '-q', 'main')
    put(files(r('2026.12.05.2', 'Main’s.'), ...older))
    git('commit', '-qm', 'main')
    expect(
      spawnSync('git', ['merge', '--squash', 'branch'], { cwd: dir }).status,
    ).not.toBe(0)

    const run = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts/data-renumber.ts'), 'branch'],
      { cwd: dir, encoding: 'utf8' },
    )
    expect(run.stderr).toBe('')
    expect(run.stdout).toContain('Renumbered 2026.12.05.2 → 2026.12.05.3')
    expect(git('diff', '--name-only', '--diff-filter=U')).toBe('')
    const read = (f: string) => readFileSync(path.join(dir, f), 'utf8')
    expect({
      version: read('data/VERSION'),
      changelog: read('data/CHANGELOG.md'),
      changes: read('data/changes.yaml'),
    }).toEqual(
      files(
        r('2026.12.05.3', 'The branch’s.'),
        r('2026.12.05.2', 'Main’s.'),
        ...older,
      ),
    )
  })
})
