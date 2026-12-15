// /bonus-rules: whether each card's sign-up bonus can be earned again, from
// the repeat rule its issuer publishes (`welcome_offer.repeat`), quoted. The
// rules and their words are the engine's (src/engine/bonus-rules.ts), which
// the iPhone app shows too.
import {
  BONUS_RULE_NOT_STATED,
  BONUS_RULES_COLUMN,
  BONUS_RULES_HAD,
  BONUS_RULES_SHORT,
  BONUS_RULES_TITLE,
  BONUS_RULES_UNPUBLISHED,
  bonusRules,
  bonusRulesLead,
  type BonusRule,
} from '../../src/engine/bonus-rules.ts'
import type { GeneratedPage, PageContext } from './context.ts'
import {
  cardIssuerAttr,
  cardSearchText,
  filterBox,
  filterScript,
} from './filter.ts'
import { esc, fitDescription, fitTitle, SITE } from './site.ts'

export function bonusRulesPage(
  ctx: PageContext,
  lastmod: string,
): GeneratedPage {
  const { offered, stated, once, groups } = bonusRules(
    ctx.catalog,
    ctx.issuerName,
    ctx.shortName,
  )

  // The rule in a few words; the issuer's sentence and quote open from it.
  const row = ({ card, label, detail, quote }: BonusRule) =>
    `<tr data-anchor="${esc(card.id)}" data-q="${cardSearchText(ctx.catalog, card, ctx.shortName)}"${cardIssuerAttr(ctx.catalog, card, ctx.shortName)}>
      <th scope="row"><a href="/cards/${esc(card.id)}">${esc(ctx.shortName(card.id))}</a></th>
      <td>${
        detail === '' && quote === null
          ? `<b>${esc(label)}</b>`
          : `<details class="ye-row"><summary><b>${esc(label)}</b></summary><p>${esc(detail)}</p>${quote === null ? '' : `<p class="muted">"${esc(quote)}"</p>`}</details>`
      }</td>
    </tr>`

  // How many cards have each kind of rule, as tiles: once per card, each
  // wait, and no stated rule.
  const all = groups.flatMap((g) => g.rules)
  const waits = [
    ...new Set(
      all.flatMap((r) => {
        const m = r.card.welcome_offer?.repeat?.after_months
        return m === undefined ? [] : [m]
      }),
    ),
  ].sort((a, b) => a - b)
  const waitName = (months: number) =>
    months % 12 === 0 && months > 48
      ? `${String(months / 12)} years`
      : `${String(months)} months`
  const tile = (name: string, n: number, note: string) =>
    `<div><span class="tile-name">${esc(name)}</span><span class="tile-num">${String(n)}<small> ${n === 1 ? 'card' : 'cards'}</small></span><span class="muted">${esc(note)}</span></div>`
  const tiles = `<div class="vs-tiles">${[
    tile('Once per card', once, 'Never again on that card'),
    ...waits.map((m) =>
      tile(
        `Wait ${waitName(m)}`,
        all.filter((r) => r.card.welcome_offer?.repeat?.after_months === m)
          .length,
        'Between bonuses',
      ),
    ),
    tile(BONUS_RULE_NOT_STATED, offered - stated, 'No rule published'),
  ].join('')}</div>`
  const title = fitTitle([
    "Can you get a credit card's sign-up bonus again?",
    'Can you get a sign-up bonus again?',
  ])
  const description = fitDescription([
    `Each card's rule for earning its welcome bonus a second time, quoted from the bank: once per card, or not within 24, 48 or more months.`,
    `Each card's rule for earning its welcome bonus again, from the bank's terms.`,
  ])
  const path = '/bonus-rules'
  const body = `
      <h1>${esc(BONUS_RULES_TITLE)}</h1>
      <p class="updated">Updated ${esc(ctx.dayWords(lastmod))}</p>
      ${tiles}
      <details class="fine"><summary>About these rules</summary><p>${esc(bonusRulesLead(offered, stated, once))}</p><p>${esc(BONUS_RULES_UNPUBLISHED)}</p></details>
      <p><a href="/#wallet&amp;had">${esc(BONUS_RULES_HAD.link)}</a>${esc(BONUS_RULES_HAD.rest)}</p>
      <p>The offers themselves, ranked by what each is worth: <a href="/welcome-offers">best welcome offers</a>.</p>
      ${filterBox('Find a card or bank', 'Sapphire, Amex Platinum, Southwest…')}
      <p id="no-match" hidden>No cards match.</p>
      <div data-filtered>${groups
        .map(
          ({ issuer, rules }) =>
            `<section class="issuer" data-section><h2>${esc(ctx.issuerName(issuer))}</h2>
        <div class="table-box"><table class="compare">
          <thead><tr><th scope="col">Card</th><th scope="col">${esc(BONUS_RULES_COLUMN)}</th></tr></thead>
          <tbody>${rules.map(row).join('')}</tbody>
        </table></div></section>`,
        )
        .join('')}</div>
      ${filterScript()}`
  return {
    file: 'bonus-rules.html',
    path,
    lastmod,
    html: ctx.layout({
      title,
      description,
      path,
      body,
      crumbs: [{ name: BONUS_RULES_SHORT, path }],
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: title,
        description,
        url: `${SITE}${path}`,
        dateModified: lastmod,
      },
    }),
  }
}
