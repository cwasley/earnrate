// Everything a page module needs, built once from the catalog, so a test
// can render a page from the same data the build uses.
import {
  cardChecked,
  checkedDetail,
  checkedLine,
  offerChecked,
  offerSeenText,
} from '../../src/engine/checked.ts'
import {
  dateRange,
  longDate,
  quarterYear,
  shortDate,
} from '../../src/engine/text.ts'
import { cardText, issuerName } from '../../src/format/card-text.ts'
import type { Card } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { CheckMode } from '../../src/schema/checks.ts'
import type { OgImage } from './og.ts'
import { ruleKit } from './rules.ts'
import { esc, pageKit } from './site.ts'

export type GeneratedPage = {
  file: string // under site-dist: "quarterly/2026-q4.html"
  path: string // its address: "/quarterly/2026-q4"
  html: string
  lastmod: string
  noindex?: boolean // left out of the sitemap
  canonical?: string // another page's path, indexed in its place
  image?: OgImage // its preview image, drawn with the card and store pages'
}

export function pageContext(
  catalog: Catalog,
  options: {
    today: string
    dataVersion: string
    // The day a page passed the weekly check, for one that isn't a card's
    // (checks/pages.json); null without a pass on its current quotes.
    pageCheckedOn?: (url: string) => string | null
  },
) {
  const todayWords = longDate(options.today)
  return {
    catalog,
    today: options.today,
    todayWords,
    // "Nov 4, 2026": a page's "Updated" date, from its lastmod, in the
    // format the pages give every other date.
    dayWords: shortDate,
    pageCheckedOn: options.pageCheckedOn ?? (() => null),
    thisQuarter: quarterYear(options.today),
    ...cardText(catalog, () => options.today),
    ...pageKit(catalog, { dataVersion: options.dataVersion, todayWords }),
    ...ruleKit(catalog, options.today),
    ...checkKit(catalog),
  }
}

// The checked dates every page shows (src/engine/checked.ts), from the
// source check's status file when the build has one. They never move a
// page's lastmod, sitemap entry, dateModified or IndexNow: those follow the
// facts (scripts/lastmod.ts).
export function checkKit(catalog: Catalog) {
  const byId = new Map(catalog.cards.map((c) => [c.id, c]))
  const { shortName } = cardText(catalog)
  const issuerOf = (card: Card) => issuerName(catalog, card.issuer)
  const checked = (card: Card) => cardChecked(card, catalog)
  return {
    cardChecked: checked,
    // "Checked on Chase's pages Dec 1, 2026", or the review's "Checked
    // against Chase's terms Nov 1, 2026".
    checkedLine: (card: Card) => checkedLine(checked(card), issuerOf(card)),
    checkedDetail: (card: Card) => checkedDetail(checked(card), issuerOf(card)),
    // "offer seen on Chase's page Dec 4, 2026", or "per the bank's page as
    // of Nov 4, 2026".
    offerSeen: (card: Card) =>
      offerSeenText(
        offerChecked(card, catalog),
        card,
        catalog.issuers.find((i) => i.id === card.issuer),
      ),
    // A page about many cards: "Updated Nov 20, 2026" (its lastmod) with no
    // checks, else "Checked Dec 4, 2026 · Last changed Nov 20, 2026", where
    // Checked is the latest check of its cards, or "Checked Dec 1 – Dec 4,
    // 2026" with the cards checked earlier named behind a tap.
    // The latest check of these cards, for schema.org's lastReviewed; null
    // with no check later than their reviews.
    lastReviewed: (cardIds: readonly string[]): string | null => {
      const days = cardIds
        .map((id) => byId.get(id))
        .filter((c) => c !== undefined)
        .map(checked)
        .filter((c) => c.by !== 'review')
        .map((c) => c.day)
        .sort()
      return days.at(-1) ?? null
    },
    // `offers`: the cards' offer checks, for a page about their offers.
    updatedHtml: (
      lastmod: string,
      cardIds: readonly string[],
      mode: CheckMode = 'full',
    ): string => {
      const dates = [...new Set(cardIds)]
        .map((id) => byId.get(id))
        .filter((c) => c !== undefined)
        .map((c) => ({
          card: c,
          ...(mode === 'offers' ? offerChecked(c, catalog) : checked(c)),
        }))
      if (!dates.some((d) => d.by !== 'review'))
        return `<p class="updated">Updated ${esc(shortDate(lastmod))}</p>`
      const day = dates.reduce((a, d) => (d.day > a ? d.day : a), '')
      const older = dates
        .filter((d) => d.day < day)
        .sort((a, b) => a.day.localeCompare(b.day))
      const changed = `Last changed ${shortDate(lastmod)}`
      if (older.length === 0)
        return `<p class="updated">Checked ${esc(shortDate(day))} · ${esc(changed)}</p>`
      const named = older.map(
        (d) => `${shortName(d.card.id)} ${shortDate(d.day)}`,
      )
      return `<details class="updated checked-on checked-older"><summary>Checked ${esc(dateRange(older[0]?.day ?? day, day))} · ${esc(changed)}</summary><p>${esc(named.join(', '))}.</p></details>`
    },
  }
}

export type PageContext = ReturnType<typeof pageContext>
