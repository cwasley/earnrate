// "Is the fee worth it?" on a card page: `feeCheckView` next to a no-fee
// card at `fee_baseline`'s rate, one view per level (Less, Typical, More,
// or how much the card's brand is used), each built here and switched with
// radio buttons and :has(). Every dropdown starts closed. Only someone who
// holds the card sees it, and it stays out of sight until
// site/cards/held-fee.ts has counted the credits they've marked used, so it
// never shows a figure that isn't theirs. "Your cards" is a link to /rate.
import type { MarkedCard } from '../../src/engine/credit-marks.ts'
import { cardOn, onNewTerms } from '../../src/engine/account-terms.ts'
import type { Card, Credit } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { AccountTerms } from '../../src/schema/perks.ts'
import type { WalletCard } from '../../src/schema/wallet.ts'
import {
  FEE_CHECK_COMPARED,
  FEE_CHECK_COUNTED,
  FEE_CHECK_FEWER,
  FEE_CHECK_NOT_COUNTED,
  FEE_CHECK_TITLE,
  feeCheckBasis,
  feeCheckView,
  type FeeCheckBasis,
  type FeeCheckView,
} from '../../src/engine/fee-check.ts'
import {
  feeBar,
  feeLegend,
  morePerks,
  type FeeBarRow,
} from '../../src/format/fee-bar.ts'
import { VALUATION_PROFILES } from '../../src/engine/profiles.ts'
import {
  SPENDING_RANGES,
  spendingAmounts,
  spendingLine,
  type SpendingRangeId,
} from '../../src/engine/spending-range.ts'
import { wholeDollars } from '../../src/engine/text.ts'
import { currencyValuation } from '../../src/engine/valuation.ts'
import type { PageContext } from './context.ts'
import { esc } from './site.ts'

// Where a card page sends "Your cards": /rate, with the card to weigh.
export const yourCardsHref = (cardId: string) => `/rate#fee=${cardId}`

export const YOUR_CARDS = 'Your cards'

// What the page hands its script: the card's year with no credit marked, at
// each monthly amount a tap can set and each point value one switch in My
// wallet can.
export type HeldFeeData = {
  cardId: string
  currency: string
  cents: number // earnrate's default
  marked: MarkedCard
  years: {
    cents: number
    range: SpendingRangeId | null
    note: string | null // "$500 to $1,000 a month"
    basis: FeeCheckBasis
    // "What's counted" once the holder has valued a free night that has no
    // point cap; null for a card without one.
    valued: string[] | null
  }[]
  // A card whose terms depend on when the account opened: `years` on the new
  // ones, and what says whether this holder has them (`standingUnder`).
  since?: {
    terms: AccountTerms
    credits: Pick<Credit, 'id' | 'period'>[]
    years: HeldFeeData['years']
  }
}

type HeldYear = HeldFeeData['years'][number]

function heldYears(
  catalog: Catalog,
  card: Card,
  today: string,
): HeldYear[] | null {
  const { currency } = card
  const heavy = (VALUATION_PROFILES['points-heavy'] as Record<string, number>)[
    currency
  ]
  const uncapped = card.free_nights.some((n) => n.points === undefined)
  const night_values = Object.fromEntries(
    card.free_nights.map((n) => [n.id, 1]),
  )
  const years: HeldYear[] = []
  for (const own of [undefined, ...(heavy === undefined ? [] : [heavy])])
    for (const range of [null, ...SPENDING_RANGES.map((r) => r.id)]) {
      const valuations = own === undefined ? {} : { [currency]: own }
      const amounts = spendingAmounts(catalog, { range })
      const yearOf = (more: Pick<WalletCard, 'night_values'>) =>
        feeCheckBasis(catalog, card, today, {
          wallet: {
            valuations,
            memberships: [],
            cards: [{ id: card.id, cap_usage: {}, activated: [], ...more }],
          },
          spending:
            range === null
              ? null
              : { lines: amounts.middle.lines, typical: false },
        })
      const basis = yearOf({})
      if (basis === null) return null
      years.push({
        cents: currencyValuation(catalog, { valuations }, currency)
          .centsPerUnit,
        range,
        note: range === null ? null : spendingLine(amounts),
        valued: uncapped
          ? (yearOf({ night_values })?.counted.baseline ?? null)
          : null,
        basis: {
          ...basis,
          // An amount tapped takes the place of Less, Typical and More, and
          // `said` is only for answers in words.
          levels: basis.levels
            .filter(
              (l) =>
                range === null ||
                basis.tap.kind === 'brand' ||
                l.id === basis.tap.level,
            )
            .map((l) => ({ ...l, said: { baseline: [], cards: null } })),
        },
      })
    }
  return years
}

export function heldFeeData(
  catalog: Catalog,
  card: Card,
  today: string,
): HeldFeeData | null {
  const { currency } = card
  const years = heldYears(catalog, card, today)
  if (years === null) return null
  const moved = onNewTerms(catalog, card.id, today)
  const terms = catalog.perks?.account_terms?.cards.find(
    (t) => t.card === card.id,
  )
  const newCard = moved?.cards.find((c) => c.id === card.id)
  const newYears = moved && newCard && heldYears(moved, newCard, today)
  return {
    cardId: card.id,
    currency,
    cents: currencyValuation(catalog, { valuations: {} }, currency)
      .centsPerUnit,
    marked: {
      credits: cardOn(catalog, card, today).credits.map(({ id, enroll }) => ({
        id,
        enroll,
      })),
      free_nights: card.free_nights.map(({ id }) => ({ id })),
    },
    years,
    ...(terms && newYears
      ? {
          since: {
            terms,
            credits: card.credits.map(({ id, period }) => ({ id, period })),
            years: newYears,
          },
        }
      : {}),
  }
}

// What it earns over its fee: two bars on one scale.
function barsHtml(v: FeeCheckView): string {
  const { earns, fee } = feeBar(v)
  const head = (r: FeeBarRow) =>
    `<p><span>${esc(r.label)}</span> <strong>${esc(r.value)}</strong></p>`
  const span = (kind: string, width: number) =>
    `<span data-part="${kind}" style="width:${String(width)}%"></span>`
  return `<div class="fee-bars"><div>${head(earns)}<div class="fee-bar" aria-hidden="true">${earns.segments.map((s) => span(s.kind, s.width)).join('')}</div></div><div>${head(fee)}<div class="fee-bar" aria-hidden="true">${span('fee', fee.width)}</div></div></div>`
}

// What the section says above its tap at one level. `note`: the monthly
// amount, where one was tapped.
export function feeTopHtml(
  v: FeeCheckView,
  note: string | null = null,
): string {
  // The line on credits not yet marked says what they'd add, as on /rate.
  const legend = feeLegend(v)
    .filter((l) => l.kind !== 'potential' || v.ifMarkedLine === null)
    .map(
      (l) =>
        `<li><i data-part="${l.kind}"></i>${esc(l.label)} <strong>${esc(wholeDollars(l.value))}</strong></li>`,
    )
    .join('')
  const result =
    v.zero === null
      ? `<p class="fee-result" data-kind="${v.kind}"><strong>${esc(v.result)}</strong> ${esc(v.resultNote)}</p>`
      : `<p class="fee-result" data-kind="zero">${esc(v.zero.note)}</p>`
  return `<p class="fee-headline">${esc(v.headline)}</p>${barsHtml(v)}${legend === '' ? '' : `<ul class="fee-legend">${legend}</ul>`}${result}${v.ifMarkedLine === null ? '' : `<ul class="fee-legend"><li><i data-part="potential"></i><p>${esc(v.ifMarkedLine)}</p></li></ul>`}${v.breakEven === null ? '' : `<p class="fee-note">${esc(v.breakEven)}</p>`}${note === null ? '' : `<p class="fee-note">${esc(note)}</p>`}`
}

// The dropdowns under the tap, and the perks named.
export function feeRestHtml(v: FeeCheckView): string {
  const rows = `<details class="fee-more"><summary>${esc(v.rows.title)}</summary><dl class="fee-rows">${v.rows.items
    .map(
      (r) =>
        `<div${r.zero ? ' data-zero' : ''}><dt>${esc(r.label)}${r.detail === '' ? '' : `<span>${esc(r.detail)}</span>`}</dt><dd>${esc(r.value)}</dd></div>`,
    )
    .join('')}</dl></details>`
  const credits =
    v.credits === null
      ? ''
      : `<details class="fee-more"><summary>${esc(v.credits.title)} <span class="fee-sum">${esc(v.credits.summary)}</span></summary><ul class="fee-credits">${v.credits.tiles
          .map(
            (t) =>
              `<li${t.picked ? ' data-picked' : ''}><span>${esc(t.name)}${t.worth === null ? '' : ` <strong>${esc(t.worth)}</strong>`}</span><span class="fee-tile-note">${esc(t.picked ? 'Counted' : (t.needs ?? 'Not counted'))}</span></li>`,
          )
          .join('')}</ul></details>`
  const n = v.notCounted
  const perks =
    n === null || n.shown.length + n.more.length === 0
      ? ''
      : `<div class="fee-perks"><p class="fee-perks-title">${esc(FEE_CHECK_NOT_COUNTED)}</p>${n.shown.length === 0 ? '' : `<ul>${n.shown.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`}${n.more.length === 0 ? '' : `<ul class="fee-perks-rest">${n.more.map((p) => `<li>${esc(p)}</li>`).join('')}</ul><details class="fee-more"><summary><span>${esc(morePerks(n.shown.length, n.more.length))}</span><span>${esc(FEE_CHECK_FEWER)}</span></summary></details>`}</div>`
  return `${rows}${credits}${perks}`
}

export const feeCountedHtml = (v: FeeCheckView): string =>
  v.counted.map((t) => `<p>${esc(t)}</p>`).join('')

export function feeCheckViews(
  basis: FeeCheckBasis,
): { id: string; view: FeeCheckView; first: boolean }[] {
  const first = feeCheckView(basis)
  if (first.tap === null)
    return [{ id: basis.tap.level, view: first, first: true }]
  return first.tap.options.map((o) => ({
    id: o.id,
    view: feeCheckView(basis, { level: o.id }),
    first: o.id === first.tap?.selected,
  }))
}

// In place of the figures when only /rate can work them out: amounts set by
// category, a point value of the person's own, or this page's script not
// loading.
export const FEE_ELSEWHERE = {
  amounts: 'See it with your amounts',
  values: 'See it with your point values',
  error: 'See it with your cards',
}
const SCRIPT_FAILED =
  "const s=this.previousElementSibling;s.querySelector('[data-fee-figures]').hidden=true;s.querySelector('[data-fee-elsewhere=error]').hidden=false"

// Where links to a card page's fee section land, saved home pages' included.
export const FEE_ANCHOR = 'annual-fee'

// `anchored` is off inside a section that has the anchor itself.
export function feeWorthSection(
  ctx: PageContext,
  card: Card,
  anchored = true,
): string {
  const data = heldFeeData(ctx.catalog, card, ctx.today)
  const basis = data?.years[0]?.basis
  if (data === null || basis === undefined) return ''
  const views = feeCheckViews(basis)
  const tap = (views.find((x) => x.first) ?? views[0])?.view.tap ?? null
  const at = (id: string, first: boolean) =>
    ` data-level="${esc(id)}"${first ? ' data-first' : ''}`
  const each = (render: (v: FeeCheckView) => string, tag = 'div', what = '') =>
    views
      .map(
        ({ id, view, first }) =>
          `<${tag} class="fee-level"${at(id, first)}${what}>${render(view)}</${tag}>`,
      )
      .join('')
  const baseline = views[0]?.view.resultNote.replace(/^next to /, '') ?? ''
  const against = `<p class="fee-label">${esc(FEE_CHECK_COMPARED)}</p><div class="seg fee-against"><a href="${esc(yourCardsHref(card.id))}">${esc(YOUR_CARDS)}</a><span aria-current="true">${esc(baseline.charAt(0).toUpperCase() + baseline.slice(1))}</span></div>`
  const tapHtml =
    tap === null
      ? ''
      : `<div class="fee-tap"><div class="fee-ask"><p class="fee-label" id="fee-ask">${esc(tap.ask)}</p>${each((v) => esc(v.tap?.short ?? ''), 'p')}</div><div class="seg" role="radiogroup" aria-labelledby="fee-ask">${tap.options
          .map(
            (o) =>
              `<label><input type="radio" name="fee-level" value="${esc(o.id)}"${o.id === tap.selected ? ' checked' : ''} />${esc(o.name)}</label>`,
          )
          .join('')}</div></div>`
  const first = views[0]?.view
  const elsewhere = Object.entries(FEE_ELSEWHERE)
    .map(
      ([kind, text]) =>
        `<p data-fee-elsewhere="${kind}" hidden><a href="${esc(yourCardsHref(card.id))}">${esc(text)}</a></p>`,
    )
    .join('')
  return `<h2${anchored ? ` id="${FEE_ANCHOR}"` : ''}>${esc(FEE_CHECK_TITLE)}</h2>
      <div data-held-fee><div data-fee-figures style="visibility: hidden">
      ${against}
      <div class="fee-check">
      ${each((v) => feeTopHtml(v), 'div', ' data-fee-top')}
      ${tapHtml}
      ${each(feeRestHtml, 'div', ' data-fee-rest')}
      </div>
      <details class="fine"><summary>${esc(FEE_CHECK_COUNTED)}</summary><div data-fee-counted>${first === undefined ? '' : feeCountedHtml(first)}</div></details>
      </div>${elsewhere}<script type="application/json" data-fee-data>${JSON.stringify(data).replace(/</g, '\\u003c')}</script></div><script type="module" src="/card-credits.js" onerror="${SCRIPT_FAILED}"></script>`
}
