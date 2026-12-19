#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import {
  DATA_DIR,
  loadCatalog,
  checksFile,
  loadChecks,
  loadTaxPayments,
} from '../data/load.ts'
import { localToday } from '../engine/periods.ts'
import {
  compareOfferSources,
  cardsToCheck,
  compareSources,
  formatReport,
  offerSourceUrls,
  pagesForBrowser,
  pendingBrandOnly,
  pagesToConfirm,
  pagesToLoadAgain,
  withBrowserReads,
  type PageSnapshot,
  takingTurns,
  withLoads,
  type LineCache,
  type OtherSource,
  hasChanges,
  loadLine,
  needsHandCheck,
  SourcesLockSchema,
  sourceUrls,
  type SourcesLock,
  type SourcesReport,
  withPerkEvidence,
} from './check.ts'
import { fetchSnapshots } from './fetch.ts'
import {
  applyResults,
  cardResults,
  formatResults,
  formatStatus,
  handResults,
  RunResultsSchema,
  type RunResults,
} from './status.ts'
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
    issuer: { type: 'string' },
    'skip-issuer': { type: 'string' },
    once: { type: 'boolean' },
    pause: { type: 'string' },
    // The status file (checks/sources.json) to update with the cards that
    // passed: the day each last passed, never issuer text.
    record: { type: 'string' },
    // This run's verdict on each card (status.ts RunResults), for the
    // workflow to merge into the status file and for scripts/check-dates.ts.
    results: { type: 'string' },
    // Merge a results file into --record's status file, reading no pages.
    apply: { type: 'string' },
    // Comma-separated card ids a person re-read in Chrome, every quote found:
    // record a hand check for them, reading no pages.
    hand: { type: 'string' },
  },
})

if (
  (values.hand !== undefined || values.apply !== undefined) &&
  (values.update === true || values.offers === true)
) {
  process.stderr.write(
    '--hand and --apply read no pages; run them without --update or --offers.\n',
  )
  process.exit(1)
}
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
const prices = catalog.billPrices
const brandPrices = catalog.perks?.brand_prices
const currencies = catalog.countryCurrencies
const costcoTravel = catalog.costcoTravel
const pendingBrands = pendingBrandOnly(catalog)
const portQuotes = (catalog.ports ?? []).flatMap((p) =>
  (p.evidence ?? []).map((e) => ({ rule: `paid_on.${p.id}`, ...e })),
)
const cruiseQuotes = (catalog.cruiseLines ?? []).flatMap((l) =>
  l.evidence.map((e) => ({ ...e, rule: `${l.line}.${e.rule}` })),
)
const others: OtherSource[] = [
  { id: 'tax-payments', ...tax },
  ...(prices ? [{ id: 'bill-prices', ...prices }] : []),
  ...(brandPrices ? [{ id: 'brand-prices', ...brandPrices }] : []),
  // Only the pages its quotes are from: the ISO list is a large XML file.
  ...(currencies && currencies.evidence.length > 0
    ? [
        {
          id: 'country-currencies',
          source_urls: [...new Set(currencies.evidence.map((e) => e.url))],
          evidence: currencies.evidence,
        },
      ]
    : []),
  ...(costcoTravel ? [{ id: 'costco-travel', ...costcoTravel }] : []),
  ...(pendingBrands ? [pendingBrands] : []),
  ...(portQuotes.length > 0
    ? [
        {
          id: 'ports',
          source_urls: [...new Set(portQuotes.map((e) => e.url))],
          evidence: portQuotes,
        },
      ]
    : []),
  ...(cruiseQuotes.length > 0
    ? [
        {
          id: 'cruise-lines',
          source_urls: [...new Set(cruiseQuotes.map((e) => e.url))],
          evidence: cruiseQuotes,
        },
      ]
    : []),
]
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
const record = async (results: RunResults) => {
  if (values.results !== undefined)
    await writeFile(values.results, `${JSON.stringify(results, null, 2)}\n`)
  if (values.record === undefined) return
  const file = path.resolve(values.record)
  const status = applyResults(
    (await loadChecks(file)) ?? { version: 1, cards: {} },
    results,
    new Set(catalog.cards.map((c) => c.id)),
  )
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, formatStatus(status))
  process.stderr.write(`Recorded ${path.relative(process.cwd(), file)}\n`)
}
if (values.hand !== undefined || values.apply !== undefined) {
  const results =
    values.apply !== undefined
      ? RunResultsSchema.parse(JSON.parse(await readFile(values.apply, 'utf8')))
      : handResults(catalog, [...(idList(values.hand) ?? [])], today)
  if (values.hand !== undefined && results.cards.length === 0) {
    process.stderr.write('--hand takes the ids of the cards re-read\n')
    process.exit(1)
  }
  if (
    values.hand !== undefined &&
    values.record === undefined &&
    values.results === undefined
  ) {
    const file = checksFile()
    if (file !== null) values.record = file
    process.stderr.write(
      'This records the hand check on this machine only. To show it on earnrate.dev, record it on the source-checks branch: gh workflow run hand-check.yml -f cards=<ids>\n',
    )
  }
  await record(results)
  process.stdout.write(formatResults(results))
  process.exit(0)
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
    process.stderr.write(loadLine(s, `${String(seconds).padStart(3)}s`))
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
const loadAgain = (pages: string[]) =>
  fetchSnapshots(
    pages,
    (s) => {
      process.stderr.write(loadLine(s, 'again'))
    },
    pauseSeconds !== undefined ? pauseSeconds * 1000 : SAME_HOST_PAUSE_MS,
    1,
  )
let loaded = snapshots
let result = compare(loaded)
for (const next of [
  pagesToConfirm,
  (r: SourcesReport) => pagesToLoadAgain(catalog, r),
]) {
  const pages = next(result.report)
  if (pages.length === 0) continue
  loaded = withLoads(loaded, await loadAgain(pages))
  result = compare(loaded)
}
// Pages the first read couldn't read, read again in a full browser.
const browserPages = new Set<string>()
const second = pagesForBrowser(result.report)
if (second.length > 0) {
  const reads = await fetchSnapshots(
    second,
    (s) => {
      process.stderr.write(loadLine(s, 'full browser'))
    },
    pauseSeconds !== undefined ? pauseSeconds * 1000 : SAME_HOST_PAUSE_MS,
    values.once === true ? 1 : undefined,
    true,
  )
  for (const [url, s] of reads) if (s.ok) browserPages.add(url)
  loaded = withBrowserReads(loaded, reads)
  result = compare(loaded)
}
const { report, nextLock } = result
const results = cardResults(
  catalog,
  report,
  offersOnly ? 'offers' : 'full',
  today,
  browserPages,
)
const text = `${formatReport(report, today, previous, offersOnly)}\n${formatResults(results, catalog.checks)}${
  browserPages.size === 0
    ? ''
    : `\n## Pages read in a full browser\n\nThe first read couldn't read these, or only as plain HTML; a second read in a full browser could.\n\n${[...browserPages].map((u) => `- ${u}`).join('\n')}\n`
}`
process.stdout.write(text)
if (values.report) await writeFile(values.report, text)
if (values.update) {
  await writeFile(LOCK, `${JSON.stringify(nextLock, null, 2)}\n`)
  const lines: LineCache = { ...previous }
  for (const s of loaded.values())
    if (s.ok)
      lines[s.url] = [
        ...new Set(s.loads.flatMap((l) => earningLines(l.innerText))),
      ]
  await writeFile(CACHE, `${JSON.stringify(lines)}\n`)
  process.stderr.write(`Updated ${path.relative(process.cwd(), LOCK)}\n`)
}
await record(results)

process.exitCode = hasChanges(report) ? 3 : needsHandCheck(report) ? 2 : 0
