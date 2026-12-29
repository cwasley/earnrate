// "Is it worth it for you?" as HTML, drawn the same by the card pages when
// they're built, by their script when a credit is ticked, and by /rate.
// Every word and number is the engine's.
import type { CardWorthView } from '../../src/engine/offer-worth.ts'
import {
  ASK_FOR_LINK,
  EACH_YEAR_AFTER,
  WORTH_EARNS,
  WORTH_FEES,
  WORTH_NO_FEE,
  YEAR_ONE,
} from '../../src/engine/offer-worth-text.ts'
import { TWO_YEARS_PER } from '../../src/engine/next-card-text.ts'
import { wholeDollars } from '../../src/engine/text.ts'
import { esc } from '../../scripts/pages/site.ts'

export type WorthFacts = {
  offer: string | null // "$200 after $500 in 3 months"
  // Beside the amount, where nothing else on the page says it: "If about
  // $2,000 a month goes on your cards".
  assumes: string | null
}

const percent = (part: number, whole: number) =>
  whole <= 0 ? 0 : Math.round((part / whole) * 1000) / 10

const bar = (parts: { kind: string; width: number }[]) =>
  `<div class="fee-bar" aria-hidden="true">${parts.map((p) => `<span data-part="${p.kind}" style="width:${String(p.width)}%"></span>`).join('')}</div>`

// What it earns over its fees, two years of each on one scale.
function barsHtml(v: CardWorthView): string {
  const earns = v.earns.reduce((t, p) => t + p.value, 0)
  const length = Math.max(earns, v.fees)
  const head = (label: string, value: string) =>
    `<p><span>${esc(label)}</span>${value === '' ? '' : ` <strong>${esc(value)}</strong>`}</p>`
  return `<div class="fee-bars"><div>${head(WORTH_EARNS, wholeDollars(earns))}${bar(v.earns.map((p) => ({ kind: p.kind, width: percent(p.value, length) })))}</div><div>${
    v.fees > 0
      ? head(WORTH_FEES, wholeDollars(v.fees)) +
        bar([{ kind: 'fee', width: percent(v.fees, length) }])
      : head(WORTH_NO_FEE, '')
  }</div></div>`
}

export function worthTopHtml(v: CardWorthView, facts: WorthFacts): string {
  const legend =
    v.earns.length === 0
      ? ''
      : `<ul class="fee-legend">${v.earns.map((p) => `<li><i data-part="${p.kind}"></i>${esc(p.label)} <strong>${esc(wholeDollars(p.value))}</strong></li>`).join('')}</ul>`
  const amount =
    v.amount === null
      ? ''
      : `<p class="worth-amount"><strong>${esc(v.amount)}</strong>${esc(TWO_YEARS_PER)}</p>`
  const years =
    v.amount === null
      ? ''
      : `<dl class="worth-years"><div><dt>${esc(YEAR_ONE)}</dt><dd>${esc(v.yearOne)}</dd></div><div><dt>${esc(EACH_YEAR_AFTER)}</dt><dd>${esc(v.yearAfter)}</dd></div></dl>`
  // Why a bonus isn't counted always shows. How long one takes gives way to
  // the line about its fee, which is in `detail`.
  const counted = v.earns.some((p) => p.kind === 'bonus')
  const bonusLine = counted && v.feeLine !== null ? null : v.bonusLine
  const offer =
    facts.offer === null
      ? ''
      : `<p>${esc([`${facts.offer}.`, ...(bonusLine === null ? [] : [bonusLine])].join(' '))}</p>`
  const line = (text: string | null, className = '') =>
    text === null ? '' : `<p${className}>${esc(text)}</p>`
  return `<p class="worth-title" data-verdict="${v.verdict}">${esc(v.title)}</p>${line(v.refusedLine, ' class="worth-refused"')}${amount}${
    facts.assumes === null
      ? ''
      : `<p class="worth-assumes">${esc(facts.assumes)}</p>`
  }${line(v.detail)}${line(v.sideLine ?? null)}${barsHtml(v)}${legend}${years}<div class="worth-offer">${offer}${line(v.membershipLine)}<p class="fee-note">${esc(ASK_FOR_LINK)}</p></div>`
}

export const worthNotesHtml = (v: CardWorthView): string =>
  v.notes.map((n) => `<p class="fee-note">${esc(n)}</p>`).join('')

export const CHECK_SVG =
  '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.5 5 9l4.5-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'

export const worthTilesHtml = (v: CardWorthView): string =>
  (v.credits?.tiles ?? [])
    .map(
      (t) =>
        `<li><button type="button" data-credit="${esc(t.id)}" aria-pressed="${String(t.picked)}">${t.worth === null ? '' : `<strong>${esc(t.worth)}</strong>`}<span>${esc(t.name)}</span>${t.needs === null ? '' : `<span class="fee-tile-note">${esc(t.needs)}</span>`}<i>${CHECK_SVG}</i></button></li>`,
    )
    .join('')
