// A card page's credits: each one ticked adds its yearly value to every
// amount's answer, on this page only. Nothing is saved or sent.
import { cardWorthView } from '../../src/engine/offer-worth.ts'
import { spendingLine } from '../../src/engine/spending-range.ts'
import type { WorthData } from '../../scripts/pages/worth.ts'
import { worthNotesHtml, worthTopHtml } from './worth-html.ts'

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
