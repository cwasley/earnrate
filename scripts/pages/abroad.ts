// /abroad: cards with no foreign transaction fee, ranked by what the engine
// says each earns on a purchase outside the U.S., with the bonuses its
// issuer limits to U.S. purchases and the cards that charge a fee.
import { EPSILON } from '../../src/engine/compare.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  type CardFilters,
  type ExploreEntry,
} from '../../src/engine/explore.ts'
import { membershipUpgradeText } from '../../src/engine/memberships.ts'
import { ABROAD } from '../../src/engine/recommend.ts'
import { ruleWhat } from '../../src/engine/rule-text.ts'
import {
  bareRate,
  capitalize,
  costsBelowZero,
  listed,
  NETWORK_SHORT,
  pct,
  returnWords,
  shortDate,
} from '../../src/engine/text.ts'
import type { Card, Rule } from '../../src/schema/card.ts'
import { ABROAD_LABEL } from '../../site/app/purchase-options.ts'
import type { GeneratedPage, PageContext } from './context.ts'
import { costHtml, esc, fitDescription, fitTitle, SITE } from './site.ts'

export const ABROAD_PATH = '/abroad'
export const ABROAD_NAME = 'Cards for spending abroad'

// The kinds of purchase a trip is made of, as /best/ names them. The
// ranking itself is everyday spending, the cheat sheet's Abroad line.
export const ABROAD_KINDS: { category: string; label: string }[] = [
  { category: 'dining', label: 'Dining' },
  { category: 'travel.hotels', label: 'Hotels' },
  { category: 'travel.flights', label: 'Flights' },
  { category: 'transit', label: 'Transit' },
  { category: 'grocery', label: 'Groceries' },
  { category: 'gas', label: 'Gas' },
]

const SHOWN = 10

export function abroadPage(ctx: PageContext, lastmod: string): GeneratedPage {
  const { catalog, shortName, issuerName, feeLabel, art } = ctx
  const card = (id: string) => ctx.cards.get(id)
  const explore = (category: string, filters: CardFilters) =>
    exploreCards(
      catalog,
      {
        merchant: null,
        category,
        amount: null,
        channel: null,
        date: ctx.today,
        country: ABROAD,
      },
      { filters, memberships: [], valuations: {} },
    )
  const noFee: CardFilters = { ...ALL_PERSONAL_CARDS, noForeignFee: true }
  const everyday = explore('other', noFee)
  const kinds = ABROAD_KINDS.map((k) => ({
    ...k,
    r: explore(k.category, noFee),
  }))
  const allPersonal = explore('other', ALL_PERSONAL_CARDS)
  const business = explore('other', {
    ...ALL_PERSONAL_CARDS,
    business: true,
    noForeignFee: true,
  })

  const ruleOf = (e: ExploreEntry): Rule | undefined =>
    card(e.cardId)?.rules.find((r) => r.id === e.matchedRule)
  const through = (e: ExploreEntry) => {
    const end = ruleOf(e)?.valid_to
    return end === undefined ? null : shortDate(end)
  }
  const network = (e: ExploreEntry) => NETWORK_SHORT[e.network] ?? e.network

  // "Dining 4%", "Hotels 3%": the kinds where a card earns more than on
  // everything else abroad, as chips under its row.
  const more = (e: ExploreEntry) =>
    kinds.flatMap(({ label, r }) => {
      const k = r.ranked.find((x) => x.cardId === e.cardId)
      if (!k || k.effectiveReturnPct <= e.effectiveReturnPct + EPSILON)
        return []
      const end = through(k)
      return [
        {
          html: `${esc(label)} <b>${esc(pct(k.effectiveReturnPct))}</b>${end === null ? '' : ` through ${esc(end)}`}`,
        },
      ]
    })

  const row = (e: ExploreEntry, i: number) => {
    const lines = ctx.requirementLines(e.cardId, e.requirements, through(e))
    const upgrade = membershipUpgradeText(catalog, e.withMembership)
    if (upgrade) lines.push(upgrade)
    const higher = more(e)
    return `<li><span class="rank">${String(i + 1)}</span>${art(e.cardId)}<div><span class="row-head"><a class="row-link" href="/cards/${e.cardId}">${esc(shortName(e.cardId))}</a> <span class="rate">${pct(e.effectiveReturnPct)}</span></span><span class="muted row-note">${esc(issuerName(e.issuer))} · ${esc(network(e))} · ${esc(feeLabel(e.cardId))}</span>${lines.length > 0 ? `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}${higher.length > 0 ? `<ul class="rate-chips">${higher.map((h) => `<li>${h.html}</li>`).join('')}</ul>` : ''}</div></li>`
  }
  const top = everyday.ranked.slice(0, SHOWN)
  const rest = everyday.ranked.slice(SHOWN)
  const ranking = `<ol class="cards">${top.map(row).join('')}</ol>${
    rest.length > 0
      ? `<details class="all-cats"><summary>The other ${String(rest.length)} cards with no foreign transaction fee</summary><ol class="cards" start="${String(SHOWN + 1)}">${rest.map((e, i) => row(e, i + SHOWN)).join('')}</ol></details>`
      : ''
  }`

  // Cards that need a membership, as rows with it named: the ones that
  // would place in the top ten shown, the rest one tap away.
  const memberRow = (e: ExploreEntry) =>
    `<li>${art(e.cardId)}<div><span class="row-head"><a class="row-link" href="/cards/${e.cardId}">${esc(shortName(e.cardId))}</a> <span class="rate">${pct(e.effectiveReturnPct)}</span></span><span class="muted row-note">${esc(issuerName(e.issuer))} · ${esc(network(e))} · ${esc(feeLabel(e.cardId))}</span></div></li>`
  const placing = everyday.membersOnly.filter(
    (e) =>
      e.effectiveReturnPct >= (top.at(-1)?.effectiveReturnPct ?? 0) - EPSILON,
  )
  const later = everyday.membersOnly.filter((e) => !placing.includes(e))
  const members =
    everyday.membersOnly.length === 0
      ? ''
      : `<h2 id="membership">Need a membership</h2>
      ${placing.length === 0 ? '' : `<ol class="cards members">${placing.map(memberRow).join('')}</ol>`}${
        later.length === 0
          ? ''
          : `<details class="all-cats"><summary>${placing.length === 0 ? `All ${String(later.length)}` : `${String(later.length)} more`}</summary><ol class="cards members">${later.map(memberRow).join('')}</ol></details>`
      }`

  const bestBusiness = business.ranked[0]
  const businessLine =
    bestBusiness &&
    bestBusiness.effectiveReturnPct >
      (everyday.ranked[0]?.effectiveReturnPct ?? 0) + EPSILON
      ? `<p>Among business cards, the <a href="/cards/${bestBusiness.cardId}">${esc(shortName(bestBusiness.cardId))}</a> earns ${esc(pct(bestBusiness.effectiveReturnPct))} abroad with no foreign transaction fee.</p>`
      : ''

  const kindLists = kinds
    .map(({ label, r }) => {
      const best = r.ranked.slice(0, 3)
      if (best.length === 0) return ''
      return `<div><dt>${esc(label)}</dt><dd>${best
        .map((e) => {
          const end = through(e)
          return `<a href="/cards/${e.cardId}">${esc(shortName(e.cardId))}</a> ${esc(pct(e.effectiveReturnPct))}${end === null ? '' : ` (through ${esc(end)})`}`
        })
        .join(' · ')}</dd></div>`
    })
    .join('')

  // Bonuses an issuer pays only on U.S. purchases, and the ones it pays
  // only outside it, on every card open to applicants, as of today.
  const geographic = (geography: Rule['geography']) =>
    catalog.cards
      .filter((c) => c.applications_closed === undefined)
      .flatMap((c) => {
        const rules = c.rules.filter(
          (r) =>
            r.geography === geography &&
            (r.valid_from === undefined || r.valid_from <= ctx.today) &&
            (r.valid_to === undefined || r.valid_to >= ctx.today),
        )
        return rules.length === 0 ? [] : [{ card: c, rules }]
      })
  const ruleLine = (c: Card, rules: Rule[]) => {
    const seen = new Set<string>()
    const parts = rules.flatMap((r) => {
      const text = `${bareRate(r.rate, c.currency)} on ${ruleWhat(catalog, r, c)}${r.requires?.membership === undefined ? '' : ` with ${ctx.membershipName(r.requires.membership)}`}`
      if (seen.has(text)) return []
      seen.add(text)
      return [text]
    })
    return `<li><a href="/cards/${c.id}">${esc(shortName(c.id))}</a>: ${esc(listed(parts))}</li>`
  }
  const home = geographic('us_only')
  const away = geographic('foreign_only')

  const charging = allPersonal.ranked
    .concat(allPersonal.membersOnly)
    .filter((e) => card(e.cardId)?.foreign_transaction_fee !== 0)
    .sort(
      (a, b) =>
        (card(b.cardId)?.foreign_transaction_fee ?? 0) -
          (card(a.cardId)?.foreign_transaction_fee ?? 0) ||
        b.effectiveReturnPct - a.effectiveReturnPct,
    )
  const feeCell = (e: ExploreEntry) => {
    const fee = card(e.cardId)?.foreign_transaction_fee
    return fee === null || fee === undefined ? 'Not on file' : pct(fee)
  }
  const feeTable = `<div class="table-box"><table class="compare fees-abroad">
          <thead><tr><th scope="col">Card</th><th scope="col">Fee</th><th scope="col">Nets abroad</th></tr></thead>
          <tbody>${charging
            .map(
              (e) =>
                `<tr><th scope="row"><a href="/cards/${e.cardId}">${esc(shortName(e.cardId))}</a></th><td>${esc(feeCell(e))}</td><td>${costHtml(esc(capitalize(returnWords(e.effectiveReturnPct))), costsBelowZero(e.effectiveReturnPct))}</td></tr>`,
            )
            .join('')}</tbody>
        </table></div>`
  const unknown = charging.filter(
    (e) => card(e.cardId)?.foreign_transaction_fee === null,
  )

  // Store cards that work only at their store have no answer abroad, so
  // they're in neither count.
  const usable = new Set(
    [...allPersonal.ranked, ...allPersonal.membersOnly].map((e) => e.cardId),
  )
  const storeOnly = catalog.cards.filter(
    (c) =>
      !c.business && c.applications_closed === undefined && !usable.has(c.id),
  )
  const free = everyday.ranked.length + everyday.membersOnly.length
  const highestFee = Math.max(
    0,
    ...charging.map((e) => card(e.cardId)?.foreign_transaction_fee ?? 0),
  )
  const tiles = `<div class="vs-tiles">
        <div class="ahead"><span class="tile-name">No foreign fee</span><span class="tile-num">${String(free)}<small> cards</small></span><span class="muted">${String(everyday.ranked.length)} for anyone${everyday.membersOnly.length === 0 ? '' : `, ${String(everyday.membersOnly.length)} with a membership`}</span></div>
        <div><span class="tile-name">Charge a fee</span><span class="tile-num">${String(charging.length)}<small> cards</small></span><span class="muted">${highestFee > 0 ? `Up to ${esc(pct(highestFee))} of each purchase` : ''}</span></div>
      </div>`
  const title = fitTitle([
    'Best credit cards to use abroad, from issuer terms',
    'Best credit cards to use abroad',
  ])
  const description = fitDescription([
    `${String(free)} U.S. credit cards with no foreign transaction fee, ranked by what they earn outside the U.S., and the bonuses that pay only at home.`,
    `U.S. credit cards with no foreign transaction fee, ranked by what they earn abroad.`,
  ])
  const body = `
      <h1>${esc(ABROAD_NAME)}</h1>
      <p>Personal cards with no foreign transaction fee, ranked on everyday spending after foreign fees. U.S.-only bonuses don’t apply. Acceptance varies by network. A second card on the same network may be refused too.</p>
      ${tiles}
      ${ranking}
      <details class="fine"><summary>How this is worked out</summary><p class="updated">Updated ${esc(ctx.dayWords(lastmod))}</p><p>From each bank's terms, on a purchase outside the U.S. that isn't in a bonus category. Points are counted at earnrate's default values. Each row names the card's network; earnrate has no data on where each network is taken abroad.</p>${storeOnly.length === 0 ? '' : `<p>Not counted: ${esc(listed(storeOnly.map((c) => shortName(c.id))))}, which work only at their own store.</p>`}</details>
      ${members}
      ${businessLine}
      <h2>Top three by kind of purchase</h2>
      <dl class="facts abroad-kinds">${kindLists}</dl>
      ${
        home.length === 0
          ? ''
          : `<h2>Bonuses that stay in the U.S.</h2>
      <details class="all-cats"><summary>The ${String(home.length)} cards</summary><ul>${home.map(({ card: c, rules }) => ruleLine(c, rules)).join('')}</ul><p class="muted">Abroad, the same purchase earns the card's rate on everything else.</p></details>`
      }
      ${
        away.length === 0
          ? ''
          : `<h2>Bonuses paid only abroad</h2>
      <ul>${away.map(({ card: c, rules }) => ruleLine(c, rules)).join('')}</ul>`
      }
      <h2>Cards that charge a foreign transaction fee</h2>
      <details class="all-cats"><summary>All ${String(charging.length)}, with what each nets abroad</summary>${feeTable}</details>
      <p>Abroad, earnrate takes the fee off what the card earns.${unknown.length > 0 ? ` Where the bank's pages don't state a fee, earnrate counts the usual 3% until they do.` : ''}</p>
      <p>One store? Tick “${esc(ABROAD_LABEL)}” in the <a href="/#best">card comparison</a>.</p>`
  return {
    file: 'abroad.html',
    path: ABROAD_PATH,
    lastmod,
    html: ctx.layout({
      title,
      description,
      path: ABROAD_PATH,
      body,
      crumbs: [{ name: ABROAD_NAME, path: ABROAD_PATH }],
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: title,
        description,
        url: `${SITE}${ABROAD_PATH}`,
        dateModified: lastmod,
      },
    }),
  }
}
