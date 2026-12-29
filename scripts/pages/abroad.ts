// /abroad: cards with no foreign transaction fee, ranked by what the engine
// says each earns on a purchase outside the U.S., with the bonuses its
// issuer limits to U.S. purchases and the cards that charge a fee.
import { readFileSync } from 'node:fs'
import { EPSILON } from '../../src/engine/compare.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  matchesFilters,
  type CardFilters,
  type ExploreEntry,
} from '../../src/engine/explore.ts'
import { membershipUpgradeText } from '../../src/engine/memberships.ts'
import {
  COMMON_TRIPS,
  COUNTRIES,
  countryOf,
  flagOf,
} from '../../src/engine/countries.ts'
import { ABROAD } from '../../src/engine/recommend.ts'
import { listedRules } from '../../src/engine/named-companies.ts'
import { ruleWhat, shortenedKind } from '../../src/engine/rule-text.ts'
import {
  bareRate,
  brandOnlyPlace,
  capitalize,
  costsBelowZero,
  listed,
  LOCAL_CURRENCY,
  NETWORK_SHORT,
  pct,
  returnWords,
  shortDate,
} from '../../src/engine/text.ts'
import type { Card, Rule } from '../../src/schema/card.ts'
import {
  HOW_WORKED_OUT,
  NO_NETWORK_DATA,
} from '../../site/abroad/your-cards-html.ts'
import { ABROAD_LABEL } from '../../site/app/purchase-options.ts'
import { whenVisitor } from './actions.ts'
import type { GeneratedPage, PageContext } from './context.ts'
import { costHtml, esc, fitDescription, fitTitle, SITE } from './site.ts'

export const ABROAD_PATH = '/abroad'
export const ABROAD_NAME = 'Cards for spending abroad'
// Named by site/vite.config.ts, with no hash since this page names it.
const YOUR_CARDS_SCRIPT = '/abroad-cards.js'

// The kinds of purchase a trip is made of, as /best/ names them. The
// ranking itself is everyday spending, the cheat sheet's Abroad line.
export const ABROAD_KINDS: { category: string; label: string }[] = [
  { category: 'dining', label: 'Dining' },
  { category: 'travel.hotels', label: 'Hotels' },
  { category: 'travel.flights', label: 'Flights' },
  { category: 'travel.cruise', label: 'Cruises' },
  { category: 'transit', label: 'Transit' },
  { category: 'grocery', label: 'Groceries' },
  { category: 'gas', label: 'Gas' },
]

const SHOWN = 10

// The site's one dropdown style, for this page's picker: app.css itself
// isn't on it.
const SELECT_CSS = (() => {
  const css = readFileSync(
    new URL('../../site/app/app.css', import.meta.url),
    'utf8',
  )
  const rules =
    /^select \{[^}]*\}\s*@media \(prefers-color-scheme: dark\) \{\s*select \{[^}]*\}\s*\}\s*select:focus-visible \{[^}]*\}/m.exec(
      css,
    )
  if (!rules) throw new Error('app.css has no shared select rule')
  return rules[0]
})()

const STYLES = `${SELECT_CSS}
.where { border: 0; margin: 0; padding: 0; min-width: 0; }
.where legend { padding: 0; margin-bottom: 8px; }
.where > div { display: flex; flex-wrap: wrap; gap: 8px; }
.where label:not(.where-more) { position: relative; display: flex; align-items: center; gap: 6px; min-height: 44px; padding: 6px 14px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-size: 15px; font-weight: 600; cursor: pointer; }
.where label:has(input:checked) { background: var(--accent); color: var(--surface); }
.where label:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
.where input { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: pointer; }
.where-more { display: flex; flex: 1 1 8em; max-width: 15em; }
.where select:has(option:checked:not([value=''])) { border-color: var(--accent); }
.where select { width: 100%; min-height: 44px; border-radius: 999px; padding-left: 14px; font: inherit; font-size: 16px; }
[data-answer] { container-type: inline-size; }
[data-answer]:empty { min-height: 24em; }
[data-answer] h3 { margin: 24px 0 10px; font-size: 17px; }
[data-answer] ol.cards > li { grid-template-columns: auto minmax(0, 1fr); }
[data-answer] h3:first-child + ol.cards .row-head { align-items: center; }
[data-answer] h3:first-child + ol.cards .rate { font-size: 26px; line-height: 1; }
@container (max-width: 250px) { [data-answer] .row-head { flex-wrap: wrap; } }
[data-answer] .cover { padding: 3px 9px; border-radius: 8px; background: var(--accent-soft); color: var(--accent); font-size: 14px; font-weight: 600; }`

// What a visitor with saved cards sees first: a country to tap, and which
// of their cards to use there. The answer is worked out in the browser by
// site/abroad/main.ts, loaded only for them; everyone else, and a browser
// with scripts off, sees the page without it.
function yourCardsHtml(): string {
  const tap = (code: string) =>
    `<label><input type="radio" name="country" value="${code}" /><span aria-hidden="true">${flagOf(code)}</span> ${esc(countryOf(code)?.name ?? code)}</label>`
  const rest = COUNTRIES.filter(
    (c) => !(COMMON_TRIPS as readonly string[]).includes(c.code),
  )
  const html = `<h2>Your cards</h2>
      <fieldset class="where"><legend>Where to?</legend><div>${COMMON_TRIPS.map(tap).join('')}<label class="where-more"><span class="visually-hidden">Another country</span><select><option value="">More</option>${rest.map((c) => `<option value="${c.code}">${esc(c.name)}</option>`).join('')}</select></label></div></fieldset>
      <p class="visually-hidden" role="status" data-status></p>
      <div data-answer></div>
      <h2>Every card</h2>`
  return `${whenVisitor(
    [
      { when: ['none'], html: '' },
      { when: ['other'], html },
    ],
    '',
    'your-cards',
  )}<script>${LOAD_SCRIPT}</script>`
}

// After whenVisitor's own script, so a wallet saved in another tab shows
// the section first and loads its answer next.
const LOAD_SCRIPT = `(() => {
  const box = document.getElementById('your-cards')
  let asked = false
  const load = () => {
    if (asked || box.querySelector('[data-when="other"]').hidden) return
    asked = true
    import('${YOUR_CARDS_SCRIPT}').catch(() => {
      box.hidden = true
    })
  }
  load()
  addEventListener('storage', load)
  addEventListener('pageshow', load)
})()`

export function abroadPage(
  ctx: PageContext,
  dateForEntries: (ids: string[]) => string,
): GeneratedPage {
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
        const rules = listedRules(catalog, c, ctx.today).filter(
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
  const entries = new Set(catalog.perks?.brand_only?.flatMap((b) => b.at))
  for (const { rules } of [...home, ...away]) {
    for (const { match, requires, what } of rules) {
      if (requires?.membership) entries.add(requires.membership)
      if (match.any || match.choice !== undefined || what !== undefined)
        continue
      for (const id of match.categories ?? []) entries.add(id)
      const merchants = match.merchants ?? []
      for (const id of merchants) entries.add(id)
      const kind = shortenedKind(catalog, merchants)
      if (kind) entries.add(kind)
    }
  }
  const lastmod = dateForEntries([...entries])

  const personal = catalog.cards.filter((c) =>
    matchesFilters(c, ALL_PERSONAL_CARDS),
  )
  const storeOnly = personal.filter((c) => c.only_at)
  const usable = personal.filter((c) => !c.only_at)
  const unknown = usable.filter((c) => c.foreign_transaction_fee === null)
  const restricted = usable.flatMap((c) => {
    const place = brandOnlyPlace(catalog, c.currency)
    return place === null ? [] : [{ cardId: c.id, place, net: null }]
  })
  const freeRestricted = restricted.filter(
    (e) => card(e.cardId)?.foreign_transaction_fee === 0,
  )
  const ranked = everyday.ranked.length + everyday.membersOnly.length
  const free = ranked + freeRestricted.length
  const charging = [
    ...allPersonal.ranked.concat(allPersonal.membersOnly).map((e) => ({
      cardId: e.cardId,
      net: e.effectiveReturnPct,
      place: null,
    })),
    ...restricted,
  ]
    .flatMap((e) => {
      const fee = card(e.cardId)?.foreign_transaction_fee
      return fee ? [{ ...e, fee }] : []
    })
    .sort(
      (a, b) => b.fee - a.fee || (b.net ?? -Infinity) - (a.net ?? -Infinity),
    )
  const netCell = (e: (typeof charging)[number]) =>
    e.net === null
      ? `Rewards<br>usable only<br>at ${esc(e.place)}`
      : costHtml(esc(capitalize(returnWords(e.net))), costsBelowZero(e.net))
  const feeTable = `<div class="table-box"><table class="compare fees-abroad">
          <thead><tr><th scope="col">Card</th><th scope="col">Fee</th><th scope="col">Nets abroad</th></tr></thead>
          <tbody>${charging
            .map(
              (e) =>
                `<tr><th scope="row"><a href="/cards/${e.cardId}">${esc(shortName(e.cardId))}</a></th><td>${esc(pct(e.fee))}</td><td>${netCell(e)}</td></tr>`,
            )
            .join('')}</tbody>
        </table></div>`
  const highestFee = charging[0]?.fee ?? 0
  const restrictedNote =
    freeRestricted.length === 0
      ? ''
      : `<p>The count of cards with no foreign fee includes ${esc(listed(freeRestricted.map((e) => shortName(e.cardId))))}. The rankings leave out rewards you can spend only at one brand.</p>`
  const storeNote =
    storeOnly.length === 0
      ? ''
      : `<p>Store cards excluded from both counts: ${esc(listed(storeOnly.map((c) => c.name)))}.</p>`
  const unknownNote =
    unknown.length === 0
      ? ''
      : `<p class="muted">Foreign fee not on file for ${esc(listed(unknown.map((c) => shortName(c.id))))}.</p>`
  const tiles = `<div class="vs-tiles">
        <div class="ahead"><span class="tile-name">No foreign fee</span><span class="tile-num">${String(free)}<small> cards</small></span><span class="muted">${String(ranked)} ranked: ${String(everyday.ranked.length)} for anyone${everyday.membersOnly.length === 0 ? '' : `, ${String(everyday.membersOnly.length)} with a membership`}</span></div>
        <div><span class="tile-name">Charge a fee</span><span class="tile-num">${String(charging.length)}<small> cards</small></span><span class="muted">${highestFee > 0 ? `Up to ${esc(pct(highestFee))} of each purchase` : ''}</span></div>
      </div>`
  const title = fitTitle([
    'Best credit cards to use abroad, from bank terms',
    'Best credit cards to use abroad',
  ])
  const description = fitDescription([
    `${String(ranked)} U.S. credit cards with no foreign transaction fee, ranked by what they earn outside the U.S., and the bonuses that pay only at home.`,
    `U.S. credit cards with no foreign transaction fee, ranked by what they earn abroad.`,
  ])
  const body = `
      <h1>${esc(ABROAD_NAME)}</h1>
      <p class="updated">Updated ${esc(ctx.dayWords(lastmod))}</p>
      ${yourCardsHtml()}
      <p>Personal cards with no foreign transaction fee, ranked by what each earns abroad outside its bonus categories.</p>
      <p>${esc(LOCAL_CURRENCY)}</p>
      ${tiles}
      ${ranking}
      <details class="fine"><summary>${HOW_WORKED_OUT}</summary><p>From each bank's terms, on a purchase outside the U.S. that isn't in a bonus category. Points are counted at earnrate's default values. Each row names the card's network; ${NO_NETWORK_DATA}</p>${restrictedNote}${storeNote}</details>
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
      <details class="all-cats"><summary>Fees and rewards for all ${String(charging.length)} cards</summary>${feeTable}<details class="fine"><summary>Fine print</summary><p>The net rate is what you earn after the fee. For rewards you can spend only at one brand, the table shows where you can spend them.</p></details></details>
      ${unknownNote}
      <p>One store? Tick “${esc(ABROAD_LABEL)}” in the <a href="/#best">card comparison</a>.</p>`
  return {
    file: 'abroad.html',
    path: ABROAD_PATH,
    lastmod,
    html: ctx.layout({
      title,
      description,
      path: ABROAD_PATH,
      styles: STYLES,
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
