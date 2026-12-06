import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// After squash-merging a branch whose data release collides with main's
// (data/VERSION, data/CHANGELOG.md and data/changes.yaml conflict), puts the
// branch's new releases on top of main's, each whole and renumbered past
// main's newest, and stages the three files. Main's side is kept as it is.
// Usage, on main: node scripts/data-renumber.ts <branch>

export type ReleaseFiles = {
  version: string
  changelog: string
  changes: string
}

type Split = { preamble: string; blocks: { version: string; text: string }[] }

function split(text: string, heading: RegExp): Split {
  const lines = text.split('\n')
  const first = lines.findIndex((l) => heading.test(l))
  if (first === -1) return { preamble: text, blocks: [] }
  const blocks: Split['blocks'] = []
  let start = first
  for (let i = first + 1; i <= lines.length; i++) {
    if (i === lines.length || heading.test(lines[i] ?? '')) {
      const version = heading.exec(lines[start] ?? '')?.[1] ?? ''
      blocks.push({ version, text: lines.slice(start, i).join('\n') })
      start = i
    }
  }
  return { preamble: lines.slice(0, first).join('\n'), blocks }
}

const SECTION = /^## (\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)[ \t]*$/
const RELEASE = /^- version: '?(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)'?[ \t]*$/

const parts = (v: string) => {
  const [y = '', m = '', d = '', n] = v.split('.')
  return { day: `${y}.${m}.${d}`, n: n === undefined ? 0 : Number(n) }
}

export function compareVersions(a: string, b: string): number {
  const x = parts(a)
  const y = parts(b)
  return x.day < y.day ? -1 : x.day > y.day ? 1 : x.n - y.n
}

// The first version after `top` that is no earlier than `wanted`'s day.
function nextVersion(top: string, wanted: string): string {
  if (compareVersions(wanted, top) > 0) return wanted
  const { day, n } = parts(top)
  return `${day}.${String(n + 1)}`
}

// Ends a block with exactly one blank line, so stacked blocks stay apart.
const spaced = (text: string) => `${text.replace(/\n+$/, '')}\n\n`

function newBlocks(name: string, base: Split, theirs: Split) {
  const known = new Map(base.blocks.map((b) => [b.version, b.text]))
  if (theirs.preamble !== base.preamble)
    throw new Error(`${name}: the branch changed the text above the releases`)
  const added = theirs.blocks.filter((b) => !known.has(b.version))
  for (const b of theirs.blocks) {
    const was = known.get(b.version)
    if (was !== undefined && spaced(was) !== spaced(b.text))
      throw new Error(
        `${name}: the branch edited the existing release ${b.version}; resolve it by hand`,
      )
  }
  return added
}

export function renumber(
  base: ReleaseFiles,
  ours: ReleaseFiles,
  theirs: ReleaseFiles,
): { files: ReleaseFiles; renamed: [string, string][] } {
  const log = {
    base: split(base.changelog, SECTION),
    ours: split(ours.changelog, SECTION),
    theirs: split(theirs.changelog, SECTION),
  }
  const yaml = {
    base: split(base.changes, RELEASE),
    ours: split(ours.changes, RELEASE),
    theirs: split(theirs.changes, RELEASE),
  }
  const addedLog = newBlocks('data/CHANGELOG.md', log.base, log.theirs)
  const addedYaml = newBlocks('data/changes.yaml', yaml.base, yaml.theirs)
  const versions = (bs: { version: string }[]) => bs.map((b) => b.version)
  if (versions(addedLog).join() !== versions(addedYaml).join())
    throw new Error(
      `The branch's new releases differ: CHANGELOG.md has ${versions(addedLog).join(', ') || 'none'}, changes.yaml ${versions(addedYaml).join(', ') || 'none'}`,
    )
  if (addedLog.length === 0) throw new Error('The branch adds no data release')

  let top = ours.version.trim()
  const renamed: [string, string][] = []
  // Newest first in the files; number them oldest first.
  for (const b of [...addedLog].reverse()) {
    top = nextVersion(top, b.version)
    renamed.unshift([b.version, top])
  }
  const to = new Map(renamed)
  const logBlocks = addedLog.map((b) =>
    b.text.replace(
      new RegExp(SECTION.source, 'm'),
      `## ${to.get(b.version) ?? b.version}`,
    ),
  )
  const yamlBlocks = addedYaml.map((b) => {
    const v = to.get(b.version) ?? b.version
    return b.text
      .replace(new RegExp(RELEASE.source, 'm'), `- version: '${v}'`)
      .replace(
        /^ {2}date: .*$/m,
        `  date: ${parts(v).day.replaceAll('.', '-')}`,
      )
  })
  const join = (s: Split, added: string[]) =>
    `${s.preamble}\n${added.map(spaced).join('')}${s.blocks.map((b) => b.text).join('\n')}`
  return {
    files: {
      version: `${top}\n`,
      changelog: join(log.ours, logBlocks),
      changes: join(yaml.ours, yamlBlocks),
    },
    renamed,
  }
}

const FILES = {
  version: 'data/VERSION',
  changelog: 'data/CHANGELOG.md',
  changes: 'data/changes.yaml',
} as const

function main(branch: string) {
  const git = (...args: string[]) =>
    execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 << 20 })
  const root = git('rev-parse', '--show-toplevel').trim()
  const at = (rev: string): ReleaseFiles => ({
    version: git('show', `${rev}:${FILES.version}`),
    changelog: git('show', `${rev}:${FILES.changelog}`),
    changes: git('show', `${rev}:${FILES.changes}`),
  })
  const base = git('merge-base', 'HEAD', branch).trim()
  const { files, renamed } = renumber(at(base), at('HEAD'), at(branch))
  for (const key of Object.keys(FILES) as (keyof typeof FILES)[])
    writeFileSync(path.join(root, FILES[key]), files[key])
  git('add', '--', ...Object.values(FILES))
  for (const [from, to] of renamed)
    console.log(from === to ? `Kept ${to}` : `Renumbered ${from} → ${to}`)
  console.log(
    `data/VERSION is ${files.version.trim()}; the three files are staged.`,
  )
  const moved = renamed.filter(([from, to]) => from !== to)
  for (const [from] of moved) {
    let hits = ''
    try {
      hits = git(
        'grep',
        '-n',
        '-F',
        from,
        '--',
        '.',
        ':!data/CHANGELOG.md',
        ':!data/changes.yaml',
      )
    } catch {
      // git grep exits 1 when nothing matches.
    }
    if (hits !== '')
      console.log(`Still naming ${from}; check these:\n${hits.trimEnd()}`)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const branch = process.argv[2]
  if (branch === undefined) {
    console.error('Usage: node scripts/data-renumber.ts <branch>')
    process.exit(2)
  }
  try {
    main(branch)
  } catch (e) {
    console.error((e as Error).message)
    process.exit(1)
  }
}
