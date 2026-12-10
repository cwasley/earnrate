// Holds the credit control just tapped where it was on screen while the
// report above it grows (the score's outline, then the score): scroll
// anchoring doesn't while the page top is in view. Anchoring is off while
// held so the two never both correct one change. A scroll, touch or key lets go.

// Lets go even if the score never comes or the report never renders again.
const HOLD_MS = 15_000

const LET_GO = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

let held: { el: Element; top: number } | null = null
let timer: ReturnType<typeof setTimeout> | undefined

function letGo() {
  held = null
  clearTimeout(timer)
  delete document.documentElement.dataset.rateHold
  for (const type of LET_GO) removeEventListener(type, letGo, true)
}

export function holdTapped(el: Element) {
  if (held === null)
    for (const type of LET_GO)
      addEventListener(type, letGo, { capture: true, passive: true })
  held = { el, top: el.getBoundingClientRect().top }
  clearTimeout(timer)
  timer = setTimeout(letGo, HOLD_MS)
  document.documentElement.dataset.rateHold = ''
}

// After each render, before it's painted: scrolls the held control back to
// where it was, then lets go once nothing above it is still on its way.
export function keepHeld(settled: boolean) {
  if (held === null) return
  const { el, top } = held
  if (!el.isConnected) {
    letGo()
    return
  }
  const moved = el.getBoundingClientRect().top - top
  if (Math.abs(moved) >= 1) scrollBy({ top: moved, behavior: 'instant' })
  if (settled) letGo()
}
