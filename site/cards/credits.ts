// A card page's credits. For a card the visitor doesn't have, each one
// ticked adds its yearly value to every amount's answer, on this page only.
// For one they hold, the fee section counts those they've marked used, read
// from what this browser has saved. Nothing is saved or sent.
import { localToday } from '../../src/engine/periods.ts'
import {
  feeCheckView,
  type FeeCheckLevelId,
} from '../../src/engine/fee-check.ts'
import { cardWorthView } from '../../src/engine/offer-worth.ts'
import { spendingLine } from '../../src/engine/spending-range.ts'
import {
  feeCountedHtml,
  feeRestHtml,
  feeTopHtml,
  type HeldFeeData,
} from '../../scripts/pages/fee-worth.ts'
import type { WorthData } from '../../scripts/pages/worth.ts'
import { loadRange } from '../app/spending-range.ts'
import { SPENDING_KEY } from '../app/spending-rows.ts'
import { savedRows } from '../rate/source.ts'
import { heldFee, type SavedHere } from './held-fee.ts'
import { worthNotesHtml, worthTopHtml } from './worth-html.ts'

function savedHere(): SavedHere {
  const range = loadRange()
  try {
    return {
      wallet: JSON.parse(localStorage.getItem('earnrate:wallet') ?? 'null'),
      rows: savedRows(localStorage.getItem(SPENDING_KEY)),
      range,
    }
  } catch {
    return { wallet: null, rows: null, range }
  }
}

// The fee section of a card the visitor holds, out of sight until it's
// theirs.
function showHeldFee(): void {
  const box = document.querySelector('[data-held-fee]')
  const figures = box?.querySelector<HTMLElement>('[data-fee-figures]')
  const raw = box?.querySelector('[data-fee-data]')?.textContent
  if (!box || !figures || !raw) return
  const data = JSON.parse(raw) as HeldFeeData
  const draw = () => {
    const fee = heldFee(data, savedHere(), localToday())
    for (const p of box.querySelectorAll<HTMLElement>('[data-fee-elsewhere]'))
      p.hidden = p.dataset.feeElsewhere !== fee.kind
    figures.hidden = fee.kind !== 'year'
    if (fee.kind !== 'year') return
    const at = (el: HTMLElement) =>
      feeCheckView(fee.basis, { level: el.dataset.level as FeeCheckLevelId })
    for (const el of figures.querySelectorAll<HTMLElement>('[data-fee-top]'))
      el.innerHTML = feeTopHtml(at(el), fee.note)
    for (const el of figures.querySelectorAll<HTMLElement>('[data-fee-rest]'))
      el.innerHTML = feeRestHtml(at(el))
    const view = feeCheckView(fee.basis)
    const tap = figures.querySelector<HTMLElement>('.fee-tap')
    if (tap) tap.hidden = view.tap === null
    const counted = figures.querySelector('[data-fee-counted]')
    if (counted) counted.innerHTML = feeCountedHtml(view)
    figures.style.visibility = ''
  }
  draw()
  addEventListener('storage', draw)
  addEventListener('pageshow', (e) => {
    if (e.persisted) draw()
  })
}

showHeldFee()

const box = document.querySelector('[data-worth]')
const raw = box?.querySelector('[data-worth-data]')?.textContent
const tiles = box?.querySelector('[data-worth-credits]')

if (box && raw && tiles) {
  const data = JSON.parse(raw) as WorthData
  const picked = new Set<string>()
  const draw = () => {
    for (const [id, basis] of Object.entries(data.levels)) {
      const view = cardWorthView(basis, [...picked])
      const at = (what: string) =>
        box.querySelector(`[${what}][data-level="${id}"]`)
      const top = at('data-worth-top')
      if (top)
        top.innerHTML = worthTopHtml(view, {
          offer: data.offer,
          assumes:
            basis.spending.kind === 'typical'
              ? spendingLine(basis.spending)
              : null,
        })
      const notes = at('data-worth-notes')
      if (notes) notes.innerHTML = worthNotesHtml(view)
      const sum = box.querySelector('[data-worth-sum]')
      if (sum && view.credits) sum.textContent = view.credits.summary
    }
  }
  tiles.addEventListener('click', (e) => {
    const tile = (e.target as Element).closest<HTMLElement>('[data-credit]')
    const id = tile?.dataset.credit
    if (!tile || id === undefined) return
    if (!picked.delete(id)) picked.add(id)
    tile.setAttribute('aria-pressed', String(picked.has(id)))
    draw()
  })
}
