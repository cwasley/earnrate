// /best/phone-protection and /best/rental-car-coverage: every card with the
// protection on file (data/protections.yaml), its limits and what it needs.
// The iPhone app opens these two addresses as its own screens
// (PROTECTION_PAGES in src/engine/site-paths.ts), so they can't move.
import { rateEnd } from '../../src/engine/named-companies.ts'
import { closedText } from '../../src/engine/closed.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  type ExploreEntry,
} from '../../src/engine/explore.ts'
import {
  COVERAGE_PAYS,
  PROTECTION_NEEDS,
  type Coverage,
  type ProtectionKind,
} from '../../src/engine/protections.ts'
import { capitalize, listed, pct } from '../../src/engine/text.ts'
import type { Card } from '../../src/schema/card.ts'
import {
  protectionLabel,
  protectionNote,
  protectionTerms,
  rentalPlaces,
} from '../../site/protection-text.ts'
import type { GeneratedPage, PageContext } from './context.ts'
import { ABROAD_NAME, ABROAD_PATH } from './abroad.ts'
import { chipLinks, esc, fitDescription, fitTitle, SITE } from './site.ts'

const SHOWN = 10

const PAGES: Record<
  ProtectionKind,
  {
    path: string
    category: string
    rate: string // after a card's rate
    answer: string // the link to the category's ranking
    more: string[] // other related links
    descriptions: (n: string) => string[]
  }
> = {
  cell_phone: {
    path: '/best/phone-protection',
    category: 'phone',
    rate: 'on the bill',
    answer: 'Best cards for the phone bill',
    more: [],
    descriptions: (n) => [
      `${n} U.S. credit cards that come with cell phone protection: the most each pays a claim, the deductible, claims a year and what it earns on the bill.`,
      `${n} U.S. credit cards that come with cell phone protection, with each one's limit, deductible and claims a year.`,
    ],
  },
  car_rental: {
    path: '/best/rental-car-coverage',
    category: 'travel.car_rental',
    rate: 'on the rental',
    answer: 'Best cards for car rentals',
    more: [`<a href="${ABROAD_PATH}">${esc(ABROAD_NAME)}</a>`],
    descriptions: (n) => [
      `${n} U.S. credit cards that come with rental car coverage: primary or secondary, how much, where it applies and what you must do for it to count.`,
      `${n} U.S. credit cards that come with rental car coverage: primary or secondary, and where it applies.`,
    ],
  },
}

const nameOf = (kind: ProtectionKind) => protectionLabel(kind, null)

export const protectionPath = (kind: ProtectionKind) => PAGES[kind].path

// "cell phone protection", linked, for the end of "Every card with …".
export const protectionLink = (kind: ProtectionKind) => {
  const name = nameOf(kind)
  return `<a href="${PAGES[kind].path}">${esc(name.charAt(0).toLowerCase() + name.slice(1))}</a>`
}

export const PROTECTION_LINKS = (['cell_phone', 'car_rental'] as const).map(
  (kind) => `<a href="${PAGES[kind].path}">${esc(nameOf(kind))}</a>`,
)

const STYLES = `ol.cards.covered > li { grid-template-columns: auto minmax(0, 1fr); }
.covered .rate small { color: var(--muted); font-size: 13px; font-weight: 400; }
.covered .cover { display: block; margin-top: 2px; font-size: 15px; }
.covered .ye-mark { margin-top: 6px; }`

// Runs after the lists: cards saved in this browser are marked and moved to
// the top of the list they're in. It only reads the wallet earnrate.dev
// saved, sends nothing, and marks a held card in data-held alone.
export const YOURS_SCRIPT = `(() => {
  const lists = [...document.querySelectorAll('[data-cover-list]')].map((box) => {
    const [top, rest] = box.querySelectorAll('ol')
    return { box, top, rest, rows: [...box.querySelectorAll('li[data-card]')] }
  })
  const arrange = () => {
    let held = []
    try {
      const w = JSON.parse(localStorage.getItem('earnrate:wallet'))
      if (w && Array.isArray(w.cards))
        held = w.cards.map((c) => c && c.id).filter((id) => typeof id === 'string')
    } catch {}
    for (const { box, top, rest, rows } of lists) {
      const mine = rows.filter((r) => held.includes(r.dataset.card))
      const others = rows.filter((r) => !mine.includes(r))
      for (const r of others) delete r.dataset.held
      for (const r of mine) r.dataset.held = ''
      const shown = Math.max(${String(SHOWN)}, mine.length)
      const order = [...mine, ...others]
      top.append(...(rest ? order.slice(0, shown) : order))
      if (!rest) continue
      rest.append(...order.slice(shown))
      box.querySelector('details').hidden = rest.children.length === 0
      box.querySelector('[data-rest]').textContent = rest.children.length
    }
  }
  arrange()
  addEventListener('storage', (e) => {
    if (e.key === null || e.key === 'earnrate:wallet') arrange()
  })
  addEventListener('pageshow', (e) => {
    if (e.persisted) arrange()
  })
})()`

type Terms = {
  max: number | null
  deductible: number | null
  claims: number | null
}
export type Covered = {
  card: Card
  coverage: Coverage | null
  terms: Terms
  entry: ExploreEntry | null
  // What the entry's rate takes, when it's only at stores the bank names.
  only: { stores: string[]; elsewhere: number } | null
}

export const storesOf = ({ catalog }: PageContext, category: string) =>
  [
    ...new Map(
      [...catalog.merchants.seed, ...catalog.merchants.overrides].map((m) => [
        m.id,
        m,
      ]),
    ).values(),
  ].filter((m) => m.category === category)

// Every card with the protection on file: personal cards before business
// ones, each kind by what it earns on the bill or the rental, and cards
// closed to applicants last. Rental coverage that pays first leads.
export function coveredCards(ctx: PageContext, kind: ProtectionKind) {
  const { catalog } = ctx
  const { category } = PAGES[kind]
  const answers = (merchant: string | null) =>
    [false, true].flatMap((business) => {
      const r = exploreCards(
        catalog,
        {
          merchant,
          category: merchant === null ? category : null,
          amount: null,
          channel: null,
          date: ctx.today,
          country: 'US',
        },
        {
          filters: { ...ALL_PERSONAL_CARDS, business, includeClosed: true },
          memberships: [],
          valuations: {},
        },
      )
      return [...r.ranked, ...r.membersOnly]
    })
  const anywhere = answers(null)
  const atStores = storesOf(ctx, category).map((m) => ({
    name: m.name,
    entries: answers(m.id),
  }))
  // The category's own answer misses a rate only named stores earn (Hilton
  // Aspire at 12 rental companies).
  const earns = (id: string): Pick<Covered, 'entry' | 'only'> => {
    const entry = anywhere.find((e) => e.cardId === id) ?? null
    const base = entry?.effectiveReturnPct ?? 0
    const better = atStores.flatMap(({ name, entries }) => {
      const e = entries.find((x) => x.cardId === id)
      const rule = catalog.cards
        .find((c) => c.id === id)
        ?.rules.find((r) => r.id === e?.matchedRule)
      return e && e.effectiveReturnPct > base && rule?.unverified === undefined
        ? [{ name, e }]
        : []
    })
    const best = Math.max(...better.map((b) => b.e.effectiveReturnPct))
    const at = better.filter((b) => b.e.effectiveReturnPct === best)
    return {
      entry: at[0]?.e ?? entry,
      only:
        at.length === 0
          ? null
          : { stores: at.map((b) => b.name).sort(), elsewhere: base },
    }
  }
  const level = (c: Coverage | null) =>
    kind === 'cell_phone' || c === 'primary' ? 0 : c === 'secondary' ? 1 : 2
  const entries =
    kind === 'cell_phone'
      ? (catalog.protections?.cell_phone ?? []).map((e) => ({
          ...e,
          coverage: null,
        }))
      : (catalog.protections?.car_rental ?? []).map((e) => ({
          ...e,
          coverage: e.coverage ?? null,
        }))
  return entries
    .flatMap((e): Covered[] => {
      const card = ctx.cards.get(e.card)
      return card
        ? [
            {
              card,
              coverage: e.coverage,
              terms: {
                max: e.max ?? null,
                deductible: e.deductible ?? null,
                claims: e.claims ?? null,
              },
              ...earns(e.card),
            },
          ]
        : []
    })
    .sort(
      (a, b) =>
        level(a.coverage) - level(b.coverage) ||
        Number(a.card.business) - Number(b.card.business) ||
        Number(a.card.applications_closed !== undefined) -
          Number(b.card.applications_closed !== undefined) ||
        (b.entry?.effectiveReturnPct ?? 0) - (a.entry?.effectiveReturnPct ?? 0),
    )
}

// Each limit stays whole when the line wraps.
const whole = (s: string) =>
  s
    .split(' · ')
    .map((t) => t.replaceAll(' ', '\u00a0'))
    .join('\u00a0· ')

// "Primary. That's when you rent for business.", so the bank's condition
// reads as the coverage's and not the limit's, then "Up to $60,000 ·
// Worldwide".
function coverLines(
  ctx: PageContext,
  kind: ProtectionKind,
  { card, coverage, terms }: Covered,
): string[] {
  const limits = whole(capitalize(protectionTerms(kind, terms)))
  if (kind === 'cell_phone') return limits === '' ? [] : [limits]
  const places = rentalPlaces(ctx.catalog, card.id)
  const note = protectionNote(ctx.catalog, kind, card.id)
  const type = coverage === null ? null : `${capitalize(coverage)}.`
  return [
    [type, note].filter((t) => t !== null).join(' '),
    [limits, places === note ? null : places]
      .filter((t) => t !== null && t !== '')
      .join(' · '),
  ].filter((t) => t !== '')
}

function row(ctx: PageContext, kind: ProtectionKind, c: Covered): string {
  const { card, entry, only } = c
  const end = entry && rateEnd(card, entry.matchedRule)
  const lines = entry
    ? ctx.requirementLines(
        card.id,
        entry.requirements,
        end === null ? null : ctx.dayWords(end),
      )
    : []
  if (only !== null)
    lines.unshift(
      `At ${listed(only.stores)}. ${pct(only.elsewhere)} elsewhere.`,
    )
  const closed = closedText(ctx.catalog, card)
  if (closed !== null) lines.push(`${closed}.`)
  const rate = entry
    ? ` <span class="rate">${esc(pct(entry.effectiveReturnPct))} <small>${PAGES[kind].rate}</small></span>`
    : ''
  const about = [
    ctx.issuerName(card.issuer),
    ...(card.business && kind === 'car_rental' ? ['Business card'] : []),
    ctx.feeLabel(card.id),
  ].join(' · ')
  return `<li data-card="${esc(card.id)}">${ctx.art(card.id)}<div><span class="row-head"><a class="row-link" href="/cards/${esc(card.id)}">${esc(ctx.shortName(card.id))}</a>${rate}</span>${coverLines(
    ctx,
    kind,
    c,
  )
    .map((l) => `<span class="cover">${esc(l)}</span>`)
    .join(
      '',
    )}<span class="muted row-note">${esc(about)}</span>${lines.length > 0 ? `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}<span class="ye-mark">Your card</span></div></li>`
}

function list(ctx: PageContext, kind: ProtectionKind, cards: Covered[]) {
  const rows = cards.map((c) => row(ctx, kind, c))
  const rest = rows.slice(SHOWN)
  return `<div data-cover-list><ol class="cards covered">${rows.slice(0, SHOWN).join('')}</ol>${
    rest.length === 0
      ? ''
      : `<details class="fine more-offers"><summary>The other <span data-rest>${String(rest.length)}</span></summary><ol class="cards covered">${rest.join('')}</ol></details>`
  }</div>`
}

export function protectionPage(
  ctx: PageContext,
  kind: ProtectionKind,
  categoryHref: (id: string) => string | null,
  dateFor: (cardIds: string[], ids: string[]) => string,
): GeneratedPage {
  const page = PAGES[kind]
  const name = nameOf(kind)
  const cards = coveredCards(ctx, kind)
  const ids = cards.map((c) => c.card.id)
  const lastmod = dateFor(ids, [page.category])
  const reviewed = ctx.lastReviewed(ids)
  const groups: { title: string; lead: string | null; cards: Covered[] }[] =
    kind === 'cell_phone'
      ? [
          {
            title: 'Personal cards',
            lead: null,
            cards: cards.filter((c) => !c.card.business),
          },
          {
            title: 'Business cards',
            lead: null,
            cards: cards.filter((c) => c.card.business),
          },
        ]
      : [
          ...(['primary', 'secondary'] as const).map((coverage) => ({
            title: `${capitalize(coverage)} coverage`,
            lead: `${capitalize(COVERAGE_PAYS[coverage])}.`,
            cards: cards.filter((c) => c.coverage === coverage),
          })),
          {
            title: 'Primary or secondary not on file',
            lead: null,
            cards: cards.filter((c) => c.coverage === null),
          },
        ]
  const sections = groups
    .filter((g) => g.cards.length > 0)
    .map(
      (g) => `<h2>${esc(g.title)}</h2>
      ${g.lead === null ? '' : `<p>${esc(g.lead)}</p>`}
      ${list(ctx, kind, g.cards)}`,
    )
    .join('\n      ')
  const answer = categoryHref(page.category)
  const links = [
    ...(answer === null ? [] : [`<a href="${answer}">${page.answer}</a>`]),
    ...PROTECTION_LINKS.filter((l) => !l.includes(page.path)),
    ...page.more,
  ]
  const heading = `Credit cards with ${name.charAt(0).toLowerCase()}${name.slice(1)}`
  const title = fitTitle([heading])
  const description = fitDescription(page.descriptions(String(cards.length)))
  const body = `
      <h1>${esc(heading)}</h1>
      ${ctx.updatedHtml(lastmod, ids)}
      <p class="answer">To be covered, ${esc(PROTECTION_NEEDS[kind])}.</p>
      ${sections}
      <script>${YOURS_SCRIPT}</script>
      <details class="fine"><summary>How this is worked out</summary><p>From each bank's own pages, quoted on each card's page. A card that isn't here has none on file.</p><p>Personal cards come first, then the ones that earn the most ${page.rate}${kind === 'car_rental' ? ', booked direct' : ''}. Points are counted at earnrate's default values.</p></details>
      <h2>Related</h2>
      ${chipLinks(links)}`
  return {
    file: `${page.path.slice(1)}.html`,
    path: page.path,
    lastmod,
    html: ctx.layout({
      title,
      description,
      path: page.path,
      styles: STYLES,
      body,
      crumbs: [
        { name: 'Best cards', path: '/best/' },
        { name, path: page.path },
      ],
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: title,
        description,
        url: `${SITE}${page.path}`,
        dateModified: lastmod,
        ...(reviewed === null ? {} : { lastReviewed: reviewed }),
        mainEntity: {
          '@type': 'ItemList',
          name: heading,
          itemListElement: cards.map((c, i) => ({
            '@type': 'ListItem',
            position: i + 1,
            name: c.card.name,
            description: coverLines(ctx, kind, c)
              .join(' ')
              .replace(/\u00a0/g, ' '),
          })),
        },
      },
    }),
  }
}
