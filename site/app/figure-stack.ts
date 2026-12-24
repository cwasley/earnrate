// A row's figure ("Costs $1,790/2 yrs") stays on one line beside the card's
// name, and the name wraps between words. Where that would squeeze the name
// past three lines, the row gets `data-stack` and app.css puts the figure
// under the name instead, as it does where the figure would wrap the card's
// pills.

import { lineCount, MAX_NAME_LINES } from './name-lines.ts'

const ROWS = '.result-top, .example-list li, .sheet-rows li'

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

// A row's name (the box whose left edge it starts at, and its words) and
// figure, with how many lines the name may take beside it. On a cheat sheet
// only a cost ("Costs 1%") is wide enough to squeeze a name, and two lines
// is the most a sheet row's name takes beside a rate.
function rowParts(row: HTMLElement) {
  if (row.matches('.sheet-rows li')) {
    const name = row.querySelector<HTMLElement>(
      ':scope > .sheet-card > .sheet-card-name',
    )
    const figure = row.querySelector<HTMLElement>(
      ':scope > .sheet-rate[data-cost]',
    )
    if (!name || !figure) return null
    const text =
      name.querySelector('.card-link')?.textContent ??
      name.firstChild?.textContent ??
      ''
    return { name, text, font: name, figure, lines: 2 }
  }
  const name = row.querySelector<HTMLElement>(
    ':scope > .result-name, :scope > .example-name',
  )
  const strong = name?.querySelector('strong')
  const figure = row.querySelector<HTMLElement>(':scope > .rate')
  if (!name || !strong || !figure) return null
  const text = strong.textContent
  return { name, text, font: strong, figure, lines: MAX_NAME_LINES }
}

// How wide a name's pills (CardPills.tsx) are on one line, 0 without any.
function pillsWidth(name: HTMLElement): number {
  const list = name.querySelector<HTMLElement>(':scope > .card-pills')
  const pills = list?.querySelectorAll<HTMLElement>('.card-pill')
  const first = pills?.[0]
  const measure = first ? measurer(first) : null
  if (!list || !pills || !first || !measure) return 0
  const style = getComputedStyle(first)
  const sides = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
  const gap = parseFloat(getComputedStyle(list).columnGap) || 0
  return [...pills].reduce(
    (sum, p) => sum + measure(p.textContent) + sides + gap,
    -gap,
  )
}

// Whether the row's figure goes under its name: when the name would take
// more lines beside it than it may, a word of the name wouldn't fit, or the
// card's pills would wrap. The room beside the figure is worked out from the
// name's left edge, the same in either layout, so a row never flips back and
// forth.
function stacks(row: HTMLElement): boolean {
  const parts = rowParts(row)
  if (!parts) return false
  const { name, figure } = parts
  const measure = measurer(parts.font)
  if (!measure) return false
  const style = getComputedStyle(row)
  const right =
    row.getBoundingClientRect().right -
    parseFloat(style.paddingRight) -
    parseFloat(style.borderRightWidth)
  const gap = parseFloat(style.columnGap) || 0
  const beside =
    right - name.getBoundingClientRect().left - figure.offsetWidth - gap
  const words = parts.text.split(/\s+/).filter((w) => w !== '')
  return (
    words.some((w) => measure(w) > beside) ||
    pillsWidth(name) > beside ||
    lineCount(words, beside, measure) > parts.lines
  )
}

function set(row: HTMLElement, stack: boolean) {
  if (stack !== row.hasAttribute('data-stack'))
    row.toggleAttribute('data-stack', stack)
}

// Next card's rows all carry a wide figure ("+$701/2 yrs"), so they move it
// together: one row with it under the name puts it under in every row, and
// the list reads evenly.
function fit(row: HTMLElement) {
  const group = row.closest('.new-card')
  if (!group) {
    set(row, stacks(row))
    return
  }
  const rows = [...group.querySelectorAll<HTMLElement>('.result-top')]
  const stack = rows.some(stacks)
  for (const r of rows) set(r, stack)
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
