// "Is the fee worth it?" on a card page: `feeCheckView` next to a no-fee
// card at `fee_baseline`'s rate, one view per level (Less, Typical, More,
// or how much the card's brand is used), each built here and switched with
// radio buttons and :has(), with no script. Every dropdown starts closed.
// A static page can't know the visitor's cards, so "Your cards" is a link
// to /rate.
import type { Card } from '../../src/schema/card.ts'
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
import { wholeDollars } from '../../src/engine/text.ts'
import type { PageContext } from './context.ts'
import { esc } from './site.ts'

// Where a card page sends "Your cards": /rate, with the card to weigh.
export const yourCardsHref = (cardId: string) => `/rate#fee=${cardId}`

export const YOUR_CARDS = 'Your cards'

// What it earns over its fee: two bars on one scale.
function barsHtml(v: FeeCheckView): string {
  const { earns, fee } = feeBar(v)
  const head = (r: FeeBarRow) =>
    `<p><span>${esc(r.label)}</span> <strong>${esc(r.value)}</strong></p>`
  const span = (kind: string, width: number) =>
    `<span data-part="${kind}" style="width:${String(width)}%"></span>`
  return `<div class="fee-bars"><div>${head(earns)}<div class="fee-bar" aria-hidden="true">${earns.segments.map((s) => span(s.kind, s.width)).join('')}</div></div><div>${head(fee)}<div class="fee-bar" aria-hidden="true">${span('fee', fee.width)}</div></div></div>`
}

// What the section says above its tap at one level.
export function feeTopHtml(v: FeeCheckView): string {
  const legend = feeLegend(v)
    .map(
      (l) =>
        `<li><i data-part="${l.kind}"></i>${esc(l.label)} <strong>${esc(wholeDollars(l.value))}</strong></li>`,
    )
    .join('')
  const result =
    v.zero === null
      ? `<p class="fee-result" data-kind="${v.kind}"><strong>${esc(v.result)}</strong> ${esc(v.resultNote)}</p>`
      : `<p class="fee-result" data-kind="zero">${esc(v.zero.note)}</p>`
  return `<p class="fee-headline">${esc(v.headline)}</p>${barsHtml(v)}${legend === '' ? '' : `<ul class="fee-legend">${legend}</ul>`}${result}${v.breakEven === null ? '' : `<p class="fee-note">${esc(v.breakEven)}</p>`}`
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

// Where links to a card page's fee section land, saved home pages' included.
export const FEE_ANCHOR = 'annual-fee'

// `anchored` is off inside a section that has the anchor itself.
export function feeWorthSection(
  ctx: PageContext,
  card: Card,
  anchored = true,
): string {
  const basis = feeCheckBasis(ctx.catalog, card, ctx.today)
  if (basis === null) return ''
  const views = feeCheckViews(basis)
  const tap = (views.find((x) => x.first) ?? views[0])?.view.tap ?? null
  const at = (id: string, first: boolean) =>
    ` data-level="${esc(id)}"${first ? ' data-first' : ''}`
  const each = (render: (v: FeeCheckView) => string, tag = 'div') =>
    views
      .map(
        ({ id, view, first }) =>
          `<${tag} class="fee-level"${at(id, first)}>${render(view)}</${tag}>`,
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
  const counted = views[0]?.view.counted ?? []
  return `<h2${anchored ? ` id="${FEE_ANCHOR}"` : ''}>${esc(FEE_CHECK_TITLE)}</h2>
      ${against}
      <div class="fee-check">
      ${each(feeTopHtml)}
      ${tapHtml}
      ${each(feeRestHtml)}
      </div>
      <details class="fine"><summary>${esc(FEE_CHECK_COUNTED)}</summary>${counted.map((t) => `<p>${esc(t)}</p>`).join('')}</details>`
}
