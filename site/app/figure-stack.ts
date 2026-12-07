// A row's figure ("Costs $1,790/2 yrs") stays on one line beside the card's
// name, and the name wraps between words. Where that would squeeze the name
// past three lines, the row gets `data-stack` and app.css puts the figure
// under the name instead.

import { lineCount, MAX_NAME_LINES } from './name-lines.ts'

const ROWS = '.result-top, .example-list li'

let context: CanvasRenderingContext2D | null | undefined

function measurer(el: Element): ((text: string) => number) | null {
  context ??= document.createElement('canvas').getContext('2d')
  if (!context) return null
  const style = getComputedStyle(el)
  const ctx = context
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  return (text) => {
    ctx.font = font
    return ctx.measureText(text).width
  }
}

// Whether the row's figure goes under its name: when the name would take
// more than three lines beside it, or a word of the name wouldn't fit. The
// room beside the figure is worked out from the name's left edge, the same
// in either layout, so a row never flips back and forth.
function stacks(row: HTMLElement): boolean {
  const name = row.querySelector<HTMLElement>(
    ':scope > .result-name, :scope > .example-name',
  )
  const strong = name?.querySelector('strong')
  const figure = row.querySelector<HTMLElement>(':scope > .rate')
  if (!name || !strong || !figure) return false
  const measure = measurer(strong)
  if (!measure) return false
  const style = getComputedStyle(row)
  const right =
    row.getBoundingClientRect().right -
    parseFloat(style.paddingRight) -
    parseFloat(style.borderRightWidth)
  const gap = parseFloat(style.columnGap) || 0
  const beside =
    right - name.getBoundingClientRect().left - figure.offsetWidth - gap
  const words = strong.textContent.split(/\s+/).filter((w) => w !== '')
  return (
    words.some((w) => measure(w) > beside) ||
    lineCount(words, beside, measure) > MAX_NAME_LINES
  )
}

function fit(row: HTMLElement) {
  const stack = stacks(row)
  if (stack !== row.hasAttribute('data-stack'))
    row.toggleAttribute('data-stack', stack)
}

// Watches every row on the page, now and as the app renders more.
export function stackFigures(root: HTMLElement) {
  if (typeof ResizeObserver === 'undefined') return
  const watched = new WeakSet<Element>()
  const resize = new ResizeObserver((entries) => {
    for (const e of entries) fit(e.target as HTMLElement)
  })
  const watch = () => {
    for (const row of root.querySelectorAll<HTMLElement>(ROWS)) {
      if (watched.has(row)) {
        fit(row)
        continue
      }
      watched.add(row)
      resize.observe(row)
    }
  }
  let queued = false
  new MutationObserver(() => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      watch()
    })
  }).observe(root, { childList: true, subtree: true, characterData: true })
  watch()
  void document.fonts.ready.then(watch)
}
