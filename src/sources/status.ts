import type { Catalog } from '../schema/catalog.ts'
import {
  checkedQuotes,
  OFFER_CHECK_RULES,
  quotesHash,
  type CheckMode,
  type CheckPass,
  type SourceStatus,
} from '../schema/checks.ts'
import type { Card } from '../schema/card.ts'
import { sourceUrls, type SourcesReport } from './check.ts'

// checks/sources.json after a run: each card checked that passed gets
// today's date for the offers check (both runs) and, from the Monday run,
// the full check. A card that didn't pass keeps its earlier date.
// `catalog` must be the one the run checked (withPerkEvidence).
export function recordStatus(
  catalog: Catalog,
  report: SourcesReport,
  mode: CheckMode,
  today: string,
  previous: SourceStatus = { version: 1, cards: {} },
): SourceStatus {
  const checked = new Set(report.checked)
  const cards: SourceStatus['cards'] = {}
  for (const card of catalog.cards) {
    const before = previous.cards[card.id] ?? {}
    if (!checked.has(card.id)) {
      if (before.offers || before.full) cards[card.id] = before
      continue
    }
    const offers = passesOffers(card, report)
      ? pass(card, 'offers', today, before.offers, varied(card, report))
      : before.offers
    const full =
      mode === 'full' && passesFull(catalog, card, report)
        ? pass(card, 'full', today, before.full, false)
        : before.full
    if (offers || full)
      cards[card.id] = {
        ...(offers ? { offers } : {}),
        ...(full ? { full } : {}),
      }
  }
  return { version: 1, cards }
}

const isOffer = (rule: string) => OFFER_CHECK_RULES.has(rule)

function passesOffers(card: Card, report: SourcesReport): boolean {
  if (checkedQuotes(card, 'offers').length === 0) return false
  return (
    !report.missingEvidence.some(
      (m) => m.cardId === card.id && isOffer(m.rule),
    ) &&
    !report.unreachable.some((u) =>
      u.quotes.some((q) => q.cardId === card.id && isOffer(q.rule)),
    )
  )
}

// Every page of the card, quoted or not, since a new earning line can turn
// up on any of them.
function passesFull(
  catalog: Catalog,
  card: Card,
  report: SourcesReport,
): boolean {
  if (checkedQuotes(card, 'full').length === 0) return false
  const own = new Set(sourceUrls(catalog, new Set([card.id])).keys())
  return (
    !report.missingEvidence.some((m) => m.cardId === card.id) &&
    !report.unreachable.some(
      (u) =>
        own.has(u.url) ||
        u.cards.includes(card.id) ||
        u.quotes.some((q) => q.cardId === card.id),
    ) &&
    !report.newLines.some((n) => own.has(n.url)) &&
    !report.newPages.some((url) => own.has(url))
  )
}

const varied = (card: Card, report: SourcesReport) =>
  report.varyingOffers.some((v) => v.cardId === card.id)

function pass(
  card: Card,
  mode: CheckMode,
  today: string,
  before: CheckPass | undefined,
  variedNow: boolean,
): CheckPass {
  const hash = quotesHash(card, mode)
  const same = before?.hash === hash
  const passed = same && before.passed > today ? before.passed : today
  const lastVaried = variedNow
    ? today
    : same && before.varied !== undefined
      ? before.varied
      : undefined
  return {
    passed,
    hash,
    ...(lastVaried === undefined ? {} : { varied: lastVaried }),
  }
}

// Cards by id and each entry's keys in one order, so a run changes only the
// lines whose dates moved.
export function formatStatus(status: SourceStatus): string {
  const entry = (p: CheckPass): CheckPass => ({
    passed: p.passed,
    hash: p.hash,
    ...(p.varied === undefined ? {} : { varied: p.varied }),
  })
  const cards = Object.fromEntries(
    Object.keys(status.cards)
      .sort()
      .map((id) => {
        const c = status.cards[id] ?? {}
        return [
          id,
          {
            ...(c.offers ? { offers: entry(c.offers) } : {}),
            ...(c.full ? { full: entry(c.full) } : {}),
          },
        ]
      }),
  )
  return `${JSON.stringify({ version: 1, cards }, null, 2)}\n`
}
