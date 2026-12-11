// "Is the annual fee worth it?" on a card page: feeVerdict's answer (a
// verdict, one yearly figure and its meter, and for a card whose credits
// decide it a row each for using none, some or all of them), with what's
// counted one tap away.
import {
  BREAK_EVEN,
  feeVerdict,
  WHATS_COUNTED,
  type FeeVerdict,
} from '../../src/engine/fee-verdict.ts'
import type { FeeWorth } from '../../src/engine/fee-worth.ts'
import { wholeDollars } from '../../src/engine/text.ts'
import {
  cheaperCardsNote,
  cheaperCardsTable,
  cheaperCardsText,
  type CheaperCards,
} from './cheaper-cards.ts'
import type { PageContext } from './context.ts'
import { esc } from './site.ts'

const pct = (part: number, whole: number) =>
  `${String(Math.round((Math.min(part, whole) / whole) * 1000) / 10)}%`

function meterHtml(m: NonNullable<FeeVerdict['meter']>): string {
  const mark = pct(m.mark, m.max)
  return `<div class="worth-meter" aria-hidden="true"><div class="worth-even-row"><span class="worth-even" style="--at:${mark}">${esc(BREAK_EVEN)}</span></div><div class="worth-track">${m.fill > 0 ? `<div class="worth-fill" style="width:${pct(m.fill, m.max)}"></div>` : ''}<div class="worth-mark" style="left:${mark}"></div></div><div class="worth-scale"><span>${esc(wholeDollars(0))}</span><span>${esc(m.maxLabel)}</span></div></div>`
}

export function feeWorthSection(
  ctx: PageContext,
  w: FeeWorth,
  cheaper: CheaperCards | null = null,
): string {
  const v = feeVerdict(ctx.catalog, w, ctx.today)
  const rows =
    v.rows.length === 0
      ? ''
      : `<dl class="facts worth-rows">${v.rows.map((r) => `<div><dt>${esc(r.label)}</dt><dd class="${r.tone}">${esc(r.value)}</dd></div>`).join('')}</dl>`
  return `<h2 id="annual-fee">Is the annual fee worth it?</h2>
      <div class="worth">
      <p class="worth-verdict ${v.tone}">${esc(v.verdict)}</p>
      <p class="worth-figure">${esc(v.figure)}</p>
      <p class="worth-note">${esc(v.figureNote)}</p>
      ${v.creditsLine === null ? '' : `<p class="worth-note">${esc(v.creditsLine)}</p>`}
      ${v.meter === null ? '' : meterHtml(v.meter)}
      ${rows}
      <p class="muted worth-typical">${esc(v.typical)}</p>
      </div>${
        cheaper === null
          ? ''
          : `
      <p>Against cheaper cards, on typical spending:</p>
      ${cheaperCardsTable(ctx, cheaper)}`
      }
      <details class="fine"><summary>${esc(WHATS_COUNTED)}</summary>${v.counted.map((t) => `<p>${esc(t)}</p>`).join('')}
      ${cheaper === null ? '' : `${cheaperCardsText(ctx, cheaper)}<p class="muted">${esc(cheaperCardsNote(w.card))}</p>`}
      </details>`
}
