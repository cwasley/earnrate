#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { DATA_DIR, loadCatalog, loadTaxPayments } from '../data/load.ts'
import { localToday } from '../engine/periods.ts'
import {
  compareOfferSources,
  cardsToCheck,
  compareSources,
  formatReport,
  offerSourceUrls,
  pagesToLoadAgain,
  type PageSnapshot,
  takingTurns,
  withLoads,
  type LineCache,
  type OtherSource,
  hasChanges,
  needsHandCheck,
  SourcesLockSchema,
  sourceUrls,
  type SourcesLock,
  withPerkEvidence,
} from './check.ts'
import { fetchSnapshots } from './fetch.ts'
import { earningLines } from './text.ts'

// Exit codes: 0 nothing changed, 2 only something to check by hand (see
// needsHandCheck), 3 something changed. 1 stays free for crashes, so CI can
// tell them apart.
const { values } = parseArgs({
  options: {
    update: { type: 'boolean' },
    report: { type: 'string' },
    dump: { type: 'string' },
    // Comma-separated card ids (or tax-payments): check only their pages.
    cards: { type: 'string' },
    // Only the welcome offer quotes, on the pages that carry them (the
    // Thursday run). Reports only; the lock stays as it is.
    offers: { type: 'boolean' },
    // Comma-separated issuer ids: check only (or all but) their cards'
    // pages. CI checks Amex in a job of its own (see data/CLAUDE.md).
    issuer: { type: 'string' },
    'skip-issuer': { type: 'string' },
    // Read each page once, not twice, and wait this many seconds between
    // pages from one site: for an issuer that limits how many pages one
    // address may load.
    once: { type: 'boolean' },
    pause: { type: 'string' },
  },
})

if (values.offers && values.update) {
  process.stderr.write(
    '--offers checks only offer quotes and never updates the lock; run --update without it.\n',
  )
  process.exit(1)
}
const offersOnly = values.offers === true

// Between two pages from one site in the offers-only run, which is
// scheduled and has time to spare.
const SAME_HOST_PAUSE_MS = 10_000

const LOCK = path.join(DATA_DIR, 'sources.lock.json')
// Gitignored: issuer text stays on this machine.
const CACHE = path.join(DATA_DIR, '..', '.sources-cache.json')
const today = localToday()

let lock: SourcesLock = { version: 1, pages: {} }
try {
  lock = SourcesLockSchema.parse(JSON.parse(await readFile(LOCK, 'utf8')))
} catch (e) {
  if (!(e instanceof Error && 'code' in e && e.code === 'ENOENT')) throw e
}

// data/perks.yaml's quotes are read with their card's pages, as its own.
const catalog = withPerkEvidence(await loadCatalog())
// Pages that aren't a card's, checked the same way; `--cards` takes their ids.
const tax = await loadTaxPayments()
const others: OtherSource[] = [{ id: 'tax-payments', ...tax }]
const idList = (value: string | undefined) =>
  value === undefined
    ? undefined
    : new Set(
        value
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean),
      )
const only = idList(values.cards)
const unknown = [...(only ?? [])].filter(
  (id) =>
    !catalog.cards.some((c) => c.id === id) && !others.some((o) => o.id === id),
)
if (unknown.length > 0) {
  process.stderr.write(`Unknown card id: ${unknown.join(', ')}\n`)
  process.exit(1)
}
const issuers = idList(values.issuer)
const skipIssuers = idList(values['skip-issuer'])
const unknownIssuers = [...(issuers ?? []), ...(skipIssuers ?? [])].filter(
  (id) => !catalog.issuers.some((i) => i.id === id),
)
if (unknownIssuers.length > 0) {
  process.stderr.write(`Unknown issuer id: ${unknownIssuers.join(', ')}\n`)
  process.exit(1)
}
const pauseSeconds =
  values.pause === undefined ? undefined : Number(values.pause)
if (
  pauseSeconds !== undefined &&
  (!Number.isFinite(pauseSeconds) || pauseSeconds < 0)
) {
  process.stderr.write('--pause takes a number of seconds\n')
  process.exit(1)
}
const checked = cardsToCheck(catalog, others, only, issuers, skipIssuers)
const urls = offersOnly
  ? takingTurns([...offerSourceUrls(catalog, checked).keys()])
  : [...sourceUrls(catalog, checked, others).keys()]
let started = Date.now()
const snapshots = await fetchSnapshots(
  urls,
  (s) => {
    const seconds = Math.round((Date.now() - started) / 1000)
    started = Date.now()
    process.stderr.write(
      `${s.ok ? 'ok  ' : 'FAIL'} ${String(seconds).padStart(3)}s ${s.url}${s.ok ? (s.plain ? ' (plain HTML)' : '') : ` (${s.reason})`}\n`,
    )
  },
  pauseSeconds !== undefined
    ? pauseSeconds * 1000
    : offersOnly
      ? SAME_HOST_PAUSE_MS
      : 0,
  values.once === true ? 1 : undefined,
)

if (values.dump) {
  await mkdir(values.dump, { recursive: true })
  for (const s of snapshots.values()) {
    if (!s.ok) continue
    const name = s.url.replace(/^https?:\/\//, '').replace(/[^a-z0-9]+/gi, '_')
    const first = s.loads[0]
    if (!first) continue
    await writeFile(path.join(values.dump, `${name}.txt`), first.innerText)
    await writeFile(
      path.join(values.dump, `${name}.content.txt`),
      first.fullText,
    )
  }
}

let previous: LineCache = {}
try {
  previous = JSON.parse(await readFile(CACHE, 'utf8')) as LineCache
} catch {
  // No local copy yet (or in CI): removed lines are reported as counts.
}

const compare = (loaded: Map<string, PageSnapshot>) =>
  offersOnly
    ? {
        report: compareOfferSources(catalog, loaded, lock, checked),
        nextLock: lock,
      }
    : compareSources(catalog, loaded, lock, today, checked, others)
const first = compare(snapshots)
const again = pagesToLoadAgain(catalog, first.report)
const { report, nextLock } =
  again.length === 0
    ? first
    : compare(
        withLoads(
          snapshots,
          await fetchSnapshots(
            again,
            (s) => {
              process.stderr.write(
                `${s.ok ? 'ok  ' : 'FAIL'} again ${s.url}${s.ok ? '' : ` (${s.reason})`}\n`,
              )
            },
            pauseSeconds !== undefined
              ? pauseSeconds * 1000
              : SAME_HOST_PAUSE_MS,
            1,
          ),
        ),
      )
const text = formatReport(report, today, previous, offersOnly)
process.stdout.write(text)
if (values.report) await writeFile(values.report, text)
if (values.update) {
  await writeFile(LOCK, `${JSON.stringify(nextLock, null, 2)}\n`)
  const lines: LineCache = { ...previous }
  for (const s of snapshots.values())
    if (s.ok)
      lines[s.url] = [
        ...new Set(s.loads.flatMap((l) => earningLines(l.innerText))),
      ]
  await writeFile(CACHE, `${JSON.stringify(lines)}\n`)
  process.stderr.write(`Updated ${path.relative(process.cwd(), LOCK)}\n`)
}

process.exitCode = hasChanges(report) ? 3 : needsHandCheck(report) ? 2 : 0
