import { z } from 'zod'
import type { Catalog } from '../schema/catalog.ts'
import { OFFER_RULES, type Card } from '../schema/card.ts'
import { OFFER_CHECK_RULES } from '../schema/checks.ts'
import { containsQuote, earningLines, lineKey, pageKey } from './text.ts'

export type PageLoad = {
  innerText: string
  // Also collapsed and hidden sections, which innerText skips.
  fullText: string
  // Script, template and noscript contents. See splitPage.
  pageData: string
}
export type PageSnapshot =
  // `plain`: read as plain HTML, scripts off (see fetch.ts).
  | { url: string; ok: true; loads: PageLoad[]; plain?: true }
  | { url: string; ok: false; reason: string }

export const SourcesLockSchema = z.strictObject({
  version: z.literal(1),
  // Hashes of each page's earning lines, never the issuer's text itself.
  pages: z.record(
    z.string(),
    z.strictObject({
      checked: z.string(),
      lines: z.array(z.string()),
      plain: z.literal(true).optional(),
    }),
  ),
})
export type SourcesLock = z.infer<typeof SourcesLockSchema>

type QuoteRef = { cardId: string; rule: string; url: string; quote: string }

// `plain-html`: found only in a page read as plain HTML, whose scripts may
// hide or replace it, so it isn't confirmed as shown.
export type QuoteResult =
  'shown' | 'varies' | 'plain-html' | 'missing' | 'unreachable'

type MissingQuote = QuoteRef & {
  // In the page's embedded data but not its text: stale copy, or a popup
  // whose quote isn't marked `in_popup`.
  onlyInPageData: boolean
  // An offer quote in the page's hidden text but not what it shows: stale
  // copy, or a collapsed section whose quote isn't marked `in_collapsed`.
  onlyInHiddenText: boolean
  // The page was read as plain HTML: a quote the page's scripts write in
  // wouldn't be there.
  plainRead: boolean
}
type NewLines = { url: string; lines: string[]; plain: boolean }
type RemovedLines = { url: string; keys: string[]; plain: boolean }

export type SourcesReport = {
  // The cards (and other files) whose quotes the run checked: all of them,
  // or those named with --cards.
  checked: string[]
  missingEvidence: MissingQuote[]
  plainReadQuotes: QuoteRef[]
  checkedQuotes: (QuoteRef & { result: QuoteResult; loads: number })[]
  newLines: NewLines[]
  removedLines: RemovedLines[]
  // From pages loaded once: not changes until a second load agrees.
  oneLoad: {
    missingEvidence: MissingQuote[]
    newLines: NewLines[]
    removedLines: RemovedLines[]
  }
  // Pages loaded once, where an offer that varies between visits can't show.
  readOnce: string[]
  plainPages: { url: string; cards: string[] }[]
  unreachable: {
    url: string
    reason: string
    cards: string[]
    lastRead: string | null // the last day the check read it
    // What to look for when checking the page by hand.
    quotes: { cardId: string; rule: string; quote: string }[]
  }[]
  newPages: string[]
  // Offer text on some loads of a page but not others: an A/B test or a
  // targeted offer. Cards already marked `varies` aren't listed.
  varyingOffers: { cardId: string; url: string; quote: string }[]
}

// A data file other than a card that the check watches the same way, by its
// pages and quotes (data/tax-payments.yaml). Reports name it by `id`.
// The catalog with data/perks.yaml's, data/protections.yaml's and
// data/travel-sites.yaml's quotes added to their cards' evidence, under
// `<credit>.checkout`, the perk's id, the protection's or
// `travel-site.<merchant>`, so `--cards` checks them too.
export function withPerkEvidence(catalog: Catalog): Catalog {
  const perks = catalog.perks ?? { checkout: [], perks: [], activate: [] }
  const protections = catalog.protections ?? { cell_phone: [], car_rental: [] }
  const extra = new Map<string, Card['evidence']>()
  const add = (
    card: string,
    rule: string,
    quotes: { url: string; quote: string; in_popup?: true | undefined }[],
  ) =>
    extra.set(card, [
      ...(extra.get(card) ?? []),
      ...quotes.map((q) => ({
        rule,
        url: q.url,
        quote: q.quote,
        ...(q.in_popup ? { in_popup: true as const } : {}),
      })),
    ])
  for (const c of perks.checkout)
    add(c.card, `${c.credit}.checkout`, c.evidence)
  for (const p of perks.perks)
    for (const c of p.cards) add(c.card, p.id, c.evidence)
  for (const p of protections.cell_phone)
    add(p.card, 'cell-phone-protection', p.evidence)
  for (const p of protections.car_rental)
    add(p.card, 'car-rental-coverage', p.evidence)
  for (const t of catalog.travelSites ?? [])
    for (const e of t.evidence) add(e.card, `travel-site.${t.merchant}`, [e])
  if (extra.size === 0) return catalog
  return {
    ...catalog,
    cards: catalog.cards.map((card) => ({
      ...card,
      evidence: [...card.evidence, ...(extra.get(card.id) ?? [])],
    })),
  }
}

export type OtherSource = {
  id: string
  source_urls: string[]
  evidence: Card['evidence']
}

type Sourced = OtherSource & { welcome_offer?: { varies?: boolean } }

const sourced = (catalog: Catalog, others: OtherSource[]): Sourced[] => [
  ...catalog.cards,
  ...others,
]

// A plain read with none of its page's quotes is a page whose scripts write
// the details in (Bank of America's): unreachable, not every rule gone.
export function withoutEmptyPlainReads(
  catalog: Catalog,
  snapshots: Map<string, PageSnapshot>,
  others: OtherSource[] = [],
): Map<string, PageSnapshot> {
  const out = new Map(snapshots)
  for (const [url, snap] of snapshots) {
    if (!snap.ok || snap.plain !== true) continue
    const quotes = sourced(catalog, others).flatMap((c) =>
      c.evidence.filter((e) => pageKey(e.url) === url).map((e) => e.quote),
    )
    const texts = snap.loads.flatMap((l) => [l.innerText, l.fullText])
    if (quotes.length > 0 && !quotes.some((q) => containsQuote(texts, q)))
      out.set(url, {
        url,
        ok: false,
        reason:
          "the issuer's firewall refused the browser, and the page's plain HTML has none of its quotes (its scripts write them in)",
      })
  }
  return out
}

export function sourceUrls(
  catalog: Catalog,
  only?: ReadonlySet<string>,
  others: OtherSource[] = [],
): Map<string, string[]> {
  const pages = new Map<string, string[]>()
  for (const card of sourced(catalog, others)) {
    if (only && !only.has(card.id)) continue
    for (const url of card.source_urls) {
      const key = pageKey(url)
      pages.set(key, [...new Set([...(pages.get(key) ?? []), card.id])])
    }
  }
  return pages
}

// Other sources have no issuer: they go with the run that skips one, so an
// issuer's run and the rest's check each of them once.
export function cardsToCheck(
  catalog: Catalog,
  others: OtherSource[],
  only?: ReadonlySet<string>,
  issuers?: ReadonlySet<string>,
  skipIssuers?: ReadonlySet<string>,
): ReadonlySet<string> | undefined {
  if (issuers === undefined && skipIssuers === undefined) return only
  const ids = [
    ...catalog.cards
      .filter(
        (c) =>
          (issuers === undefined || issuers.has(c.issuer)) &&
          !(skipIssuers?.has(c.issuer) ?? false),
      )
      .map((c) => c.id),
    ...(issuers === undefined ? others.map((o) => o.id) : []),
  ]
  return new Set(only === undefined ? ids : ids.filter((id) => only.has(id)))
}

export { OFFER_CHECK_RULES }

// The pages carrying those quotes (mostly each card's own page), with the
// cards whose quotes are on them.
export function offerSourceUrls(
  catalog: Catalog,
  only?: ReadonlySet<string>,
): Map<string, string[]> {
  const pages = new Map<string, string[]>()
  for (const card of catalog.cards) {
    if (only && !only.has(card.id)) continue
    for (const e of card.evidence) {
      if (!OFFER_CHECK_RULES.has(e.rule)) continue
      const key = pageKey(e.url)
      pages.set(key, [...new Set([...(pages.get(key) ?? []), card.id])])
    }
  }
  return pages
}

// One page from each site in turn, so no issuer gets a run of requests
// (Amex answers a long run with its "Loading Error" page).
export function takingTurns(urls: string[]): string[] {
  const byHost = new Map<string, string[]>()
  for (const url of urls) {
    const host = new URL(url).hostname
    byHost.set(host, [...(byHost.get(host) ?? []), url])
  }
  const queues = [...byHost.values()].sort((a, b) => b.length - a.length)
  const out: string[] = []
  for (let i = 0; out.length < urls.length; i++)
    for (const q of queues) {
      const url = q[i]
      if (url !== undefined) out.push(url)
    }
  return out
}

// Each page is loaded more than once: a line counts as new only if every load
// shows it, and as removed only if no load does, so copy that varies between
// visits (A/B tests, rotating promos) isn't reported.
// With `only`, just those cards' pages are compared, and every other page
// keeps its lock entry.
export function compareSources(
  catalog: Catalog,
  snapshots: Map<string, PageSnapshot>,
  lock: SourcesLock,
  today: string,
  only?: ReadonlySet<string>,
  others: OtherSource[] = [],
): { report: SourcesReport; nextLock: SourcesLock } {
  snapshots = withoutEmptyPlainReads(catalog, snapshots, others)
  const report: SourcesReport = {
    checked: sourced(catalog, others)
      .map((c) => c.id)
      .filter((id) => !only || only.has(id)),
    missingEvidence: [],
    plainReadQuotes: [],
    checkedQuotes: [],
    newLines: [],
    removedLines: [],
    oneLoad: { missingEvidence: [], newLines: [], removedLines: [] },
    readOnce: [],
    plainPages: [],
    unreachable: [],
    newPages: [],
    varyingOffers: [],
  }
  const nextLock: SourcesLock = {
    version: 1,
    pages: only ? { ...lock.pages } : {},
  }

  for (const [url, cards] of sourceUrls(catalog, only, others)) {
    const snap = snapshots.get(url)
    if (!snap || !snap.ok) {
      const kept = lock.pages[url]
      if (kept) nextLock.pages[url] = kept
      report.unreachable.push({
        url,
        reason: snap?.ok === false ? snap.reason : 'not fetched',
        cards,
        lastRead: kept?.checked ?? null,
        quotes: sourced(catalog, others)
          .filter((c) => cards.includes(c.id))
          .flatMap((c) =>
            c.evidence
              .filter((e) => pageKey(e.url) === url)
              .map((e) => ({ cardId: c.id, rule: e.rule, quote: e.quote })),
          ),
      })
      continue
    }
    const plain = snap.plain === true
    if (plain) report.plainPages.push({ url, cards })
    const once = snap.loads.length < 2
    if (once) report.readOnce.push(url)
    const lines = once ? report.oneLoad : report
    const perLoad = snap.loads.map((l) => earningLines(l.innerText))
    const seen = new Set(perLoad.flat().map(lineKey))
    const everyLoad = (perLoad[0] ?? []).filter((line) =>
      perLoad.every((lines) => lines.some((l) => lineKey(l) === lineKey(line))),
    )
    const previous = lock.pages[url]
    if (!previous) {
      report.newPages.push(url)
    } else {
      const before = new Set(previous.lines)
      const added = everyLoad.filter((l) => !before.has(lineKey(l)))
      if (added.length > 0) lines.newLines.push({ url, lines: added, plain })
      const removed = previous.lines.filter((k) => !seen.has(k))
      if (removed.length > 0)
        lines.removedLines.push({ url, keys: removed, plain })
    }
    nextLock.pages[url] = {
      checked: today,
      lines: [...seen].sort(),
      ...(plain ? { plain: true as const } : {}),
    }
  }

  checkQuotes(catalog, snapshots, report, only, undefined, others)
  return { report, nextLock }
}

// Offer quotes only, on the pages that carry them: no earning lines and no
// lock. A changed or missing offer reads as it does in the weekly report.
export function compareOfferSources(
  catalog: Catalog,
  snapshots: Map<string, PageSnapshot>,
  lock: SourcesLock,
  only?: ReadonlySet<string>,
): SourcesReport {
  snapshots = withoutEmptyPlainReads(catalog, snapshots)
  const report: SourcesReport = {
    checked: catalog.cards
      .map((c) => c.id)
      .filter((id) => !only || only.has(id)),
    missingEvidence: [],
    plainReadQuotes: [],
    checkedQuotes: [],
    newLines: [],
    removedLines: [],
    oneLoad: { missingEvidence: [], newLines: [], removedLines: [] },
    readOnce: [],
    plainPages: [],
    unreachable: [],
    newPages: [],
    varyingOffers: [],
  }
  for (const [url, cards] of offerSourceUrls(catalog, only)) {
    const snap = snapshots.get(url)
    if (snap?.ok) {
      if (snap.plain === true) report.plainPages.push({ url, cards })
      if (snap.loads.length < 2) report.readOnce.push(url)
      continue
    }
    report.unreachable.push({
      url,
      reason: snap?.ok === false ? snap.reason : 'not fetched',
      cards,
      lastRead: lock.pages[url]?.checked ?? null,
      quotes: catalog.cards
        .filter((c) => cards.includes(c.id))
        .flatMap((c) =>
          c.evidence
            .filter(
              (e) => pageKey(e.url) === url && OFFER_CHECK_RULES.has(e.rule),
            )
            .map((e) => ({ cardId: c.id, rule: e.rule, quote: e.quote })),
        ),
    })
  }
  checkQuotes(catalog, snapshots, report, only, OFFER_CHECK_RULES)
  return report
}

// Every quote (or just those for `rules`) against the pages it cites.
function checkQuotes(
  catalog: Catalog,
  snapshots: Map<string, PageSnapshot>,
  report: SourcesReport,
  only?: ReadonlySet<string>,
  rules?: ReadonlySet<string>,
  others: OtherSource[] = [],
): void {
  for (const card of sourced(catalog, others)) {
    if (only && !only.has(card.id)) continue
    for (const e of card.evidence) {
      if (rules && !rules.has(e.rule)) continue
      const snap = snapshots.get(pageKey(e.url))
      const ref = { cardId: card.id, rule: e.rule, url: e.url, quote: e.quote }
      const record = (result: QuoteResult) =>
        report.checkedQuotes.push({
          ...ref,
          result,
          loads: snap?.ok === true ? snap.loads.length : 0,
        })
      if (!snap?.ok) {
        record('unreachable')
        continue
      }
      // An old offer left in hidden markup must not back the current one.
      const hidden =
        e.in_popup === true ||
        e.in_collapsed === true ||
        !OFFER_RULES.has(e.rule)
      const texts = (l: PageLoad) => [
        l.innerText,
        ...(hidden ? [l.fullText] : []),
        ...(e.in_popup === true ? [l.pageData] : []),
      ]
      const found = containsQuote(snap.loads.flatMap(texts), e.quote)
      if (found && snap.plain === true) {
        report.plainReadQuotes.push(ref)
        record('plain-html')
      } else if (
        found &&
        e.rule === 'welcome_offer' &&
        card.welcome_offer?.varies !== true &&
        !snap.loads.every((l) => containsQuote(texts(l), e.quote))
      ) {
        report.varyingOffers.push({
          cardId: card.id,
          url: e.url,
          quote: e.quote,
        })
        record('varies')
      } else if (found) {
        record('shown')
      } else {
        record('missing')
        ;(snap.loads.length < 2 ? report.oneLoad : report).missingEvidence.push(
          {
            ...ref,
            onlyInPageData: containsQuote(
              snap.loads.map((l) => l.pageData),
              e.quote,
            ),
            onlyInHiddenText: containsQuote(
              snap.loads.map((l) => l.fullText),
              e.quote,
            ),
            plainRead: snap.plain === true,
          },
        )
      }
    }
  }
}

// Pages to load once more before reporting a missing offer: an "up to"
// offer (`varies`) can show another variant on two visits in a row.
export function pagesToLoadAgain(
  catalog: Catalog,
  report: SourcesReport,
): string[] {
  const varies = new Set(
    catalog.cards
      .filter((c) => c.welcome_offer?.varies === true)
      .map((c) => c.id),
  )
  return [
    ...new Set(
      report.missingEvidence
        .filter((m) => m.rule === 'welcome_offer' && varies.has(m.cardId))
        .map((m) => pageKey(m.url)),
    ),
  ]
}

export function pagesToConfirm(report: SourcesReport): string[] {
  const { missingEvidence, newLines, removedLines } = report.oneLoad
  return [
    ...new Set([
      ...missingEvidence.map((m) => pageKey(m.url)),
      ...newLines.map((l) => l.url),
      ...removedLines.map((l) => l.url),
    ]),
  ]
}

// A page's extra loads added to its earlier ones; a failed extra load
// leaves the page as it was.
export function withLoads(
  snapshots: Map<string, PageSnapshot>,
  extra: Map<string, PageSnapshot>,
): Map<string, PageSnapshot> {
  const merged = new Map(snapshots)
  for (const [url, more] of extra) {
    const before = merged.get(url)
    if (before?.ok && more.ok)
      merged.set(url, {
        ...before,
        loads: [...before.loads, ...more.loads],
        ...(more.plain === true ? { plain: true as const } : {}),
      })
  }
  return merged
}

// Pages to read again in a full browser before the run ends: every page
// the first read couldn't read, read only as plain HTML (which can't
// confirm a quote is shown), or read once with a quote missing and no
// second load to confirm it. Each is re-checked in the same run, so a page
// that refused the checker never waits for a person to notice.
export function pagesForBrowser(report: SourcesReport): string[] {
  return [
    ...new Set([
      ...report.unreachable.map((u) => u.url),
      ...report.plainReadQuotes.map((q) => pageKey(q.url)),
      ...report.oneLoad.missingEvidence.map((m) => pageKey(m.url)),
    ]),
  ]
}

// The full browser's reads in place of the first ones, where it could read
// the page; a page it couldn't read keeps what the first read had.
export function withBrowserReads(
  snapshots: Map<string, PageSnapshot>,
  browser: Map<string, PageSnapshot>,
): Map<string, PageSnapshot> {
  const merged = new Map(snapshots)
  for (const [url, read] of browser) {
    const before = merged.get(url)
    if (read.ok) merged.set(url, read)
    else if (!before?.ok)
      merged.set(url, {
        url,
        ok: false,
        reason: `${before?.reason ?? 'not fetched'}; in a full browser too: ${read.reason}`,
      })
  }
  return merged
}

// Removed lines alone don't count: a rule that loses its backing text is
// already caught by its evidence, and the rest is mostly rotating copy.
export function hasChanges(report: SourcesReport): boolean {
  return (
    report.missingEvidence.length > 0 ||
    report.newLines.length > 0 ||
    report.varyingOffers.length > 0
  )
}

export function needsHandCheck(report: SourcesReport): boolean {
  const { missingEvidence, newLines, removedLines } = report.oneLoad
  return (
    report.unreachable.length > 0 ||
    report.plainReadQuotes.length > 0 ||
    missingEvidence.length + newLines.length + removedLines.length > 0
  )
}

const truncate = (s: string, n: number) =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s

// The earning lines each page had at the last `--update`, kept only on the
// machine that ran it (never committed), so a local report can show the
// wording that disappeared instead of just a count.
export type LineCache = Record<string, string[]>

function whereFound(m: SourcesReport['missingEvidence'][number]): string {
  if (m.plainRead)
    return `: the issuer's firewall refused the browser, so the page was read as plain HTML without its scripts. Check it in a browser before changing the card: the page may write this text in with a script.${m.onlyInHiddenText || m.onlyInPageData ? ' Its HTML has the text, hidden, which a script may show.' : ''}`
  if (m.onlyInHiddenText)
    return ": only in the page's hidden text, not what it shows. If a section of the page that opens on click (offer details, a tab) shows it, add `in_collapsed: true` to the quote; otherwise it's stale copy and the offer has changed."
  if (m.onlyInPageData)
    return ": only in the page's embedded data, not its text. If a popup on the page shows it, add `in_popup: true` to the quote; otherwise the page no longer says it."
  return ''
}

export function loadLine(s: PageSnapshot, when: string): string {
  const note = s.ok
    ? s.plain === true
      ? ' (plain HTML)'
      : ''
    : ` (${s.reason})`
  return `${s.ok ? 'ok  ' : 'FAIL'} ${when} ${s.url}${note}\n`
}

const PLAIN_MARK = ' (read as plain HTML)'

export function formatReport(
  report: SourcesReport,
  today: string,
  previous: LineCache = {},
  offersOnly = false,
): string {
  const out = [
    offersOnly
      ? `# Welcome offer check, ${today}`
      : `# Card source check, ${today}`,
    '',
  ]
  const { oneLoad } = report
  const page = (url: string, plain: boolean) =>
    `${url}${plain ? PLAIN_MARK : ''}`
  const newLineEntries = (p: NewLines, note: string) => {
    out.push(`- ${page(p.url, p.plain)}${note}`)
    for (const l of p.lines.slice(0, 15)) out.push(`  - ${truncate(l, 220)}`)
    if (p.lines.length > 15)
      out.push(`  - …and ${String(p.lines.length - 15)} more`)
  }
  const removedEntries = (r: RemovedLines, note: string) => {
    const gone = (previous[r.url] ?? []).filter((l) =>
      r.keys.includes(lineKey(l)),
    )
    const head = `- ${page(r.url, r.plain)}`
    if (gone.length === 0) {
      out.push(`${head}: ${String(r.keys.length)} line(s)${note}`)
      return
    }
    out.push(note === '' ? head : `${head}: lines${note}`)
    for (const l of gone) out.push(`  - ${truncate(l, 220)}`)
    if (gone.length < r.keys.length)
      out.push(`  - …and ${String(r.keys.length - gone.length)} more`)
  }
  if (offersOnly)
    out.push(
      "Offers only: the welcome offer, first-year fee and ruled-out-card quotes, on the pages that carry them. Monday's full check covers the rest.",
      '',
    )
  if (!hasChanges(report) && !needsHandCheck(report)) {
    out.push(
      offersOnly
        ? 'Every welcome offer is still on its issuer page.'
        : 'Every rule is still backed by its issuer page. No new earning lines.',
    )
  }
  if (report.missingEvidence.length > 0) {
    out.push(
      ...(offersOnly
        ? [
            '## Offers whose text is gone',
            '',
            'The offer may have changed, or both visits were shown a different one: issuers show different offers to different people. Re-read the page in a clean browser and with `yarn check-sources --offers --cards <ids>` before changing the card file.',
          ]
        : [
            '## Rules whose backing text is gone',
            '',
            'The rule may have changed. Re-read the page and update the card file.',
          ]),
      '',
    )
    for (const m of report.missingEvidence) {
      out.push(
        `- **${m.cardId}** \`${m.rule}\`: "${m.quote}" (${m.url})${whereFound(m)}`,
      )
    }
    out.push('')
  }
  if (report.newLines.length > 0) {
    out.push(
      '## New earning lines',
      '',
      'Could be a new perk, a changed rate, or a promo. Worth a look.',
      '',
    )
    for (const p of report.newLines) newLineEntries(p, '')
    out.push('')
  }
  if (report.varyingOffers.length > 0) {
    out.push(
      '## Offers that differed between visits',
      '',
      "Some loads of the page showed this offer and some didn't: likely an issuer test or a targeted offer. Record the public one and add `varies: true` to the card's welcome_offer.",
      '',
    )
    for (const v of report.varyingOffers) {
      out.push(`- **${v.cardId}**: "${v.quote}" (${v.url})`)
    }
    out.push('')
  }
  if (report.plainReadQuotes.length > 0) {
    out.push(
      '## Quotes found only in a plain HTML read',
      '',
      "The issuer's firewall refused the browser, so these pages were read as plain HTML with no scripts run. Each quote is in the page's HTML but not confirmed as shown: the page's scripts may hide or replace it. Check it in a browser.",
      '',
    )
    for (const q of report.plainReadQuotes)
      out.push(`- **${q.cardId}** \`${q.rule}\`: "${q.quote}" (${q.url})`)
    out.push('')
  }
  if (
    oneLoad.missingEvidence.length +
      oneLoad.newLines.length +
      oneLoad.removedLines.length >
    0
  ) {
    out.push(
      '## Seen on one load only',
      '',
      "These pages were read once (`--once`), and the second load that would confirm what's below didn't happen or failed, so none of it counts as a change yet. Re-read the page with `yarn check-sources --cards <ids>` or in a browser.",
      '',
    )
    for (const m of oneLoad.missingEvidence)
      out.push(
        `- **${m.cardId}** \`${m.rule}\`: "${m.quote}" (${m.url}): not on its one load${whereFound(m)}`,
      )
    for (const p of oneLoad.newLines) newLineEntries(p, ': new on its one load')
    for (const r of oneLoad.removedLines)
      removedEntries(r, ' not on its one load')
    out.push('')
  }
  if (report.removedLines.length > 0) {
    out.push('## Earning lines that disappeared', '')
    for (const r of report.removedLines) removedEntries(r, '')
    out.push('')
  }
  if (report.unreachable.length > 0) {
    out.push(
      "## Pages that couldn't be checked",
      '',
      "Open each in a regular browser and check that its quotes are still there; if one isn't, re-read the page and update the card. Some read fine from your own machine: `yarn check-sources --cards <ids>`.",
      '',
    )
    for (const u of report.unreachable) {
      out.push(
        `- ${u.url} (${u.cards.join(', ')}): ${u.reason}; ${u.lastRead === null ? 'never read by the check' : `last read ${u.lastRead}`}`,
      )
      for (const q of u.quotes)
        out.push(
          `  - **${q.cardId}** \`${q.rule}\`: "${truncate(q.quote, 220)}"`,
        )
    }
    out.push('')
  }
  if (report.plainPages.length > 0) {
    out.push(
      '## Pages read as plain HTML',
      '',
      "The issuer's firewall refused the browser, so these were read as plain HTML with no scripts run: their lines and quotes come from the page's HTML, not what it shows.",
      '',
    )
    for (const p of report.plainPages)
      out.push(`- ${p.url} (${p.cards.join(', ')})`)
    out.push('')
  }
  if (report.readOnce.length > 0) {
    out.push(
      '## Pages read once',
      '',
      'Each was loaded once (`--once`), so offers that vary between visits were not looked for on them.',
      '',
    )
    for (const u of report.readOnce) out.push(`- ${u}`)
    out.push('')
  }
  if (report.newPages.length > 0) {
    out.push('## Pages checked for the first time', '')
    for (const u of report.newPages) out.push(`- ${u}`)
    out.push('')
  }
  return `${out.join('\n').trimEnd()}\n`
}
