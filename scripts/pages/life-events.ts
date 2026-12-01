// /welcome-offers/<event>: a big expense as a list of purchases
// (LIFE_EVENTS in src/engine/life-events.ts, which resolves and ranks
// them), followed by the hub's picker, so the reader taps in their own
// budget. Every sentence about a purchase comes from the store, category or
// card data.
import { EPSILON } from '../../src/engine/compare.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  type ExploreEntry,
  type ExploreOptions,
  type Exploration,
} from '../../src/engine/explore.ts'
import { TRANSFER_VALUES } from '../../src/engine/fee-worth.ts'
import {
  bestText as engineBestText,
  codingRows,
  eventAnswer,
  eventGroups,
  LIFE_EVENTS,
  noCategoryNote,
  RANKED,
  rateEnds as engineRateEnds,
  shownEntries,
  storeCodingNotes,
  type EventGroup,
  type LifeEvent,
  type Marks,
  type ResolvedLine,
  type TermsWord,
} from '../../src/engine/life-events.ts'
import {
  CARD_SURCHARGE_NOTE,
  OFFERS_MAY_DIFFER,
} from '../../src/engine/offers.ts'
import { inEffect } from '../../src/engine/periods.ts'
import {
  capitalize,
  inOrder,
  midSentence,
  num,
  pct,
} from '../../src/engine/text.ts'
import { FROM_OPENING, openFirst } from '../../src/engine/welcome-offers.ts'
import { merchantFamily } from '../../src/merchants/resolve.ts'
import type { TaxPayments } from '../../src/schema/tax-payments.ts'
import type { GeneratedPage, PageContext } from './context.ts'
import { quoteText } from './rules.ts'
import { esc, finePrint, fitDescription, fitTitle, SITE } from './site.ts'
import {
  taxAnswer,
  taxCost,
  taxEverydayNote,
  taxFeeSection,
  taxWorthSection,
} from './taxes.ts'
import {
  HUB_PATH,
  HUB_SHORT,
  OPEN_FIRST_LEAD,
  offerPicker,
  openFirstList,
  type Offers,
} from './welcome-offers.ts'

export const eventPath = (e: LifeEvent) => `${HUB_PATH}/${e.slug}`

export type EventLinks = {
  category: (id: string) => string | null // only an indexed page
  store: (id: string) => string | null
}

const HTML: Marks = { text: esc, strong: (s) => `<strong>${s}</strong>` }

const shown = (ctx: PageContext, r: Exploration) => shownEntries(ctx.catalog, r)

// "the <strong>Citi Double Cash</strong> and 3 more earn 2%"
const bestText = (ctx: PageContext, entries: ExploreEntry[]) =>
  engineBestText(ctx.catalog, entries, HTML)

// Sentences of the card rules' notes that mention a word, per card, with
// the issuer's quote that does. Cards closed to applicants and rules no
// longer in effect are left out.
export function termsNotes(
  ctx: PageContext,
  word: string,
): { cardId: string; sentences: string[]; quotes: string[] }[] {
  const has = (s: string) => s.toLowerCase().includes(word.toLowerCase())
  return ctx.catalog.cards
    .filter((c) => c.applications_closed === undefined)
    .flatMap((card) => {
      const rules = card.rules.filter(
        (r) => inEffect(r, ctx.today) && r.note !== undefined && has(r.note),
      )
      const sentences = [
        ...new Set(
          rules.flatMap((r) =>
            (r.note ?? '').split(/(?<=[.;])\s+(?=[A-Z])/).filter(has),
          ),
        ),
      ]
      if (sentences.length === 0) return []
      const ids = new Set(rules.map((r) => r.id))
      const quotes = [
        ...new Set(
          card.evidence
            .filter((e) => ids.has(e.rule) && has(e.quote))
            .map((e) => quoteText(e.quote)),
        ),
      ]
      return [{ cardId: card.id, sentences, quotes }]
    })
    .sort((a, b) =>
      ctx.shortName(a.cardId).localeCompare(ctx.shortName(b.cardId)),
    )
}

function termsSection(ctx: PageContext, t: TermsWord): string {
  const notes = termsNotes(ctx, t.word)
  if (notes.length === 0) return ''
  const items = notes
    .map(
      (n) =>
        `<li><a href="/cards/${esc(n.cardId)}">${esc(ctx.shortName(n.cardId))}</a>: ${esc(n.sentences.join(' '))}${n.quotes.length === 0 ? '' : `<br><span class="muted">${n.quotes.map((q) => `"${esc(q)}"`).join(' ')}</span>`}</li>`,
    )
    .join('')
  return finePrint(
    `<ul class="change-notes">${items}</ul>`,
    `What ${String(notes.length)} cards' terms say about ${t.what}`,
  )
}

function rankRows(ctx: PageContext, entries: ExploreEntry[]): string {
  return `<ol class="cards">${entries
    .map((e, i) => {
      const card = ctx.cards.get(e.cardId)
      const rule = card?.rules.find((r) => r.id === e.matchedRule)
      const lines = ctx.requirementLines(
        e.cardId,
        e.requirements,
        rateEnds(ctx, e),
      )
      const fine = [
        rule?.note ? `<p>${esc(rule.note)}</p>` : '',
        e.evidence
          ? `<p class="muted">"${esc(quoteText(e.evidence.quote))}"</p>`
          : '',
      ].join('')
      return `<li><span class="rank">${String(i + 1)}</span>${ctx.art(e.cardId)}<div><span class="row-head"><a class="row-link" href="/cards/${esc(e.cardId)}">${esc(ctx.shortName(e.cardId))}</a> <span class="rate">${esc(pct(e.effectiveReturnPct))}</span></span><span class="muted row-note">${esc(ctx.issuerName(e.issuer))} · ${esc(ctx.feeLabel(e.cardId))}</span>${lines.length > 0 ? `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}${finePrint(fine)}</div></li>`
    })
    .join('')}</ol>`
}

const rateEnds = (ctx: PageContext, e: ExploreEntry) =>
  engineRateEnds(ctx.catalog, e)

// Card travel sites (Chase Travel, Hotel through Amex Travel) where a
// card's rule names the site: the best card there, from the engine.
function travelSites(ctx: PageContext): string {
  const options: ExploreOptions = {
    filters: ALL_PERSONAL_CARDS,
    memberships: [],
    valuations: {},
  }
  const sites = [
    ...ctx.catalog.merchants.overrides,
    ...ctx.catalog.merchants.seed,
  ]
    .filter((m) => m.kind !== undefined && m.category.startsWith('travel'))
    .flatMap((m) => {
      const date = ctx.today
      const q = {
        merchant: m.name,
        category: null,
        amount: null,
        channel: null,
        date,
      }
      const at = exploreCards(ctx.catalog, q, options)
      const family = merchantFamily(ctx.catalog, m.id)
      const naming = at.ranked.find((e) => {
        const rule = ctx.cards
          .get(e.cardId)
          ?.rules.find((r) => r.id === e.matchedRule)
        return (
          rule?.unverified === undefined &&
          (rule?.match.merchants ?? []).some((id) => family.includes(id))
        )
      })
      if (!naming || at.ranked[0]?.cardId !== naming.cardId) return []
      const transfer = exploreCards(ctx.catalog, q, {
        ...options,
        valuations: TRANSFER_VALUES,
      }).ranked.find((e) => e.cardId === naming.cardId)
      return [{ m, e: naming, transfer }]
    })
    .sort(
      (a, b) =>
        b.e.effectiveReturnPct - a.e.effectiveReturnPct ||
        a.m.name.localeCompare(b.m.name),
    )
  if (sites.length === 0) return ''
  const rows = sites
    .map(
      ({ m, e, transfer }) =>
        `<tr><th scope="row">${esc(m.name)}</th><td><a href="/cards/${esc(e.cardId)}">${esc(ctx.shortName(e.cardId))}</a></td><td>${esc(pct(e.effectiveReturnPct))}${transfer && Math.abs(transfer.effectiveReturnPct - e.effectiveReturnPct) > EPSILON ? ` <span class="muted">(${esc(pct(transfer.effectiveReturnPct))} transferred)</span>` : ''}</td></tr>`,
    )
    .join('')
  const quotes = sites
    .filter(({ e }) => e.evidence !== null)
    .map(
      ({ m, e }) =>
        `<p>${esc(m.name)}, ${esc(ctx.shortName(e.cardId))}: "${esc(quoteText(e.evidence?.quote ?? ''))}"</p>`,
    )
    .join('')
  return `<h2 id="travel-sites">Booked through a card's travel site</h2>
      <p>Some cards pay their top travel rates only on trips booked through the issuer's own travel site. Where a card's rule names the site, the card that earns the most there:</p>
      <div class="table-box"><table class="compare"><thead><tr><th scope="col">Booked through</th><th scope="col">Best card</th><th scope="col">Earns</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${finePrint(quotes, "The issuers' words")}`
}

// How each purchase codes, with the store's own note where it has one.
function codingTable(
  ctx: PageContext,
  resolved: ResolvedLine[],
  groups: EventGroup[],
  links: EventLinks,
): string {
  const rows = codingRows(ctx.catalog, resolved, groups)
    .map(({ resolved: r, category: name, top, ends }) => {
      const href = links.category(r.category)
      const codes =
        href === null ? esc(name) : `<a href="${href}">${esc(name)}</a>`
      const best =
        top === null
          ? '—'
          : `<a href="/cards/${esc(top.cardId)}">${esc(ctx.shortName(top.cardId))}</a> <span class="muted">${esc(pct(top.effectiveReturnPct))}${ends === null ? '' : ` through ${esc(ends)}`}</span>`
      return `<tr><th scope="row">${esc(r.line.label)}</th><td>${codes}</td><td>${best}</td></tr>`
    })
    .join('')
  const stores = storeCodingNotes(ctx.catalog, resolved, {
    ...HTML,
    store: (x) => {
      const href = links.store(x.id)
      return href === null
        ? esc(x.name)
        : `<a href="${href}">${esc(x.name)}</a>`
    },
  })
  const none = noCategoryNote(ctx.catalog, resolved, HTML)
  const notes = [...stores, ...(none === null ? [] : [none])]
  return `<div class="table-box"><table class="compare"><thead><tr><th scope="col">Purchase</th><th scope="col">Counts as</th><th scope="col">Earns the most</th></tr></thead><tbody>${rows}</tbody></table></div>${
    notes.length === 0
      ? ''
      : `<ul class="change-notes">${notes.map((n) => `<li>${n}</li>`).join('')}</ul>`
  }`
}

function rankings(
  ctx: PageContext,
  event: LifeEvent,
  groups: EventGroup[],
): string {
  const block = (g: EventGroup, view: 'default' | 'transfer') => {
    const r = view === 'transfer' ? (g.transfer ?? g.personal) : g.personal
    const lines = g.lines.map((l) => l.line.label)
    const same =
      lines.length === 1 && lines[0]?.toLowerCase() === g.title.toLowerCase()
    return `<h3>${esc(capitalize(g.title))}</h3>${same ? '' : `<p class="muted">For ${esc(inOrder(lines.map(midSentence)))}</p>`}${rankRows(ctx, shown(ctx, r))}${
      view === 'default' && g.business
        ? `<p class="muted">Business cards ${esc(g.phrase)}:</p>${rankRows(ctx, shown(ctx, g.business))}`
        : ''
    }`
  }
  if (!event.travel)
    return `<h2 id="cards">The cards that earn the most</h2>${groups.map((g) => block(g, 'default')).join('')}`
  const cents = [...new Set(Object.values(TRANSFER_VALUES))]
  const option = (value: string, label: string, checked: boolean) =>
    `<label><input type="radio" name="rank-value" value="${value}"${checked ? ' checked' : ''} />${esc(label)}</label>`
  return `<h2 id="cards">The cards that earn the most</h2>
      <div class="ranks"><div class="seg" role="radiogroup" aria-label="Count points at">${option('default', "Points at earnrate's defaults", true)}${option('transfer', `If you transfer (${num(cents[0] ?? 1)}¢)`, false)}</div>
      <div class="rank-view" data-view="default">${groups.map((g) => block(g, 'default')).join('')}</div>
      <div class="rank-view" data-view="transfer"><p class="muted">Amex Membership Rewards and Chase Ultimate Rewards at ${esc(num(cents[0] ?? 1))}¢ each, what transferring them to airlines and hotels can be worth.</p>${groups.map((g) => block(g, 'transfer')).join('')}</div></div>`
}

export function lifeEventPage(
  ctx: PageContext,
  event: LifeEvent,
  offers: Offers,
  links: EventLinks,
  lastmod: (cardIds: string[], ids: string[]) => string,
  tax: TaxPayments,
): GeneratedPage {
  const path = eventPath(event)
  const { resolved, groups } = eventGroups(ctx.catalog, ctx.today, event)
  const [main] = [...groups].sort((a, b) => b.lines.length - a.lines.length)
  const everyday = main === undefined ? undefined : shown(ctx, main.personal)
  const answer =
    event.taxes && main !== undefined && everyday?.[0] !== undefined
      ? taxAnswer(ctx, tax, offers, {
          html: bestText(ctx, everyday),
          pct: everyday[0].effectiveReturnPct,
        })
      : `<p class="answer">${eventAnswer(ctx.catalog, resolved, groups, HTML)}</p>`
  const others2 = LIFE_EVENTS.filter((e) => e.slug !== event.slug).sort(
    (a, b) =>
      Number(event.related?.includes(b.slug) ?? false) -
      Number(event.related?.includes(a.slug) ?? false),
  )
  const pairs = openFirst(ctx.catalog, ctx.today)
  const title = fitTitle(event.titles)
  const description = fitDescription(event.descriptions)
  const travelLink = event.related?.includes('travel')
    ? `<p>For the honeymoon, <a href="${HUB_PATH}/travel">the cards for a big trip</a> also rank car rentals, cruises and cards' travel sites, with points at transfer value.</p>`
    : ''
  const businessLink = event.business
    ? `<p>A bill a business pays, like a practice's malpractice premium, can go on a business card: <a href="${HUB_PATH}#business">business cards' welcome offers</a>.</p>`
    : ''
  const terms = (event.terms ?? []).map((t) => ({
    html: termsSection(ctx, t),
    cards: termsNotes(ctx, t.word).map((n) => n.cardId),
  }))
  const date = lastmod(
    [...cardIdsOf(groups, offers), ...terms.flatMap((t) => t.cards)],
    idsOf(resolved),
  )
  const body = `
      <h1>${esc(event.h1)}</h1>
      <p class="updated">Updated ${esc(ctx.dayWords(date))}</p>
      ${answer}
      <h2 id="codes">Where each purchase codes</h2>
      ${codingTable(ctx, resolved, groups, links)}
      ${terms.map((t) => t.html).join('')}
      ${event.taxes ? taxFeeSection(ctx, tax) : ''}
      ${rankings(ctx, event, groups)}
      ${event.taxes && everyday?.[0] !== undefined ? taxEverydayNote(tax, everyday[0].effectiveReturnPct) : ''}
      ${event.travel ? travelSites(ctx) : ''}
      ${travelLink}
      ${event.taxes ? taxWorthSection(ctx, tax, offers) : ''}
      ${offerPicker(
        ctx,
        offers,
        event.taxes
          ? {
              heading: 'Which welcome offers a tax payment unlocks',
              lead: 'Tap about how much tax will go on a new card, and over how many months. Each offer is ranked after the fee on its minimum.',
              cost: taxCost(tax),
            }
          : {
              heading: 'Which welcome offers your budget unlocks',
              lead: 'Tap about how much will go on a new card, and over how many months.',
            },
      )}
      ${businessLink}
      <h2 id="before">Before you pay</h2>
      <ul class="change-notes">${event.taxes ? '' : `<li>${esc(CARD_SURCHARGE_NOTE)}</li>`}<li>${esc(FROM_OPENING)}</li><li>${esc(OFFERS_MAY_DIFFER)}</li></ul>
      ${finePrint(`<p>${esc(OPEN_FIRST_LEAD)}</p>${openFirstList(ctx, pairs)}`, 'Which card to open first')}
      <h2>Other big expenses</h2>
      <ul class="chip-links">${others2.map((e) => `<li><a href="${eventPath(e)}">${esc(e.name)}</a></li>`).join('')}<li><a href="${HUB_PATH}">Every welcome offer</a></li></ul>`
  return {
    file: `welcome-offers/${event.slug}.html`,
    path,
    lastmod: date,
    html: ctx.layout({
      title,
      description,
      path,
      body,
      crumbs: [
        { name: HUB_SHORT, path: HUB_PATH },
        { name: event.name, path },
      ],
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: title,
        description,
        url: `${SITE}${path}`,
        dateModified: date,
      },
    }),
  }
}

// The cards a page shows, for its lastmod: its rankings' and its offers'.
function cardIdsOf(groups: EventGroup[], offers: Offers): string[] {
  const ranked = groups.flatMap((g) =>
    [g.personal, g.transfer, g.business].flatMap((r) =>
      r === null ? [] : r.ranked.slice(0, RANKED).map((e) => e.cardId),
    ),
  )
  return [
    ...new Set([
      ...ranked,
      ...offers.personal.map((o) => o.cardId),
      ...offers.business.map((o) => o.cardId),
    ]),
  ]
}

const idsOf = (resolved: ResolvedLine[]) => [
  ...new Set(
    resolved.flatMap((r) => [r.category, ...r.merchants.map((m) => m.id)]),
  ),
]
