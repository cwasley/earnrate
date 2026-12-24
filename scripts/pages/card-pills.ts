// The pills under a card page's name, drawn with the app's own styles
// (site/app/pills.css), written into the page: only card pages have them.
import { readFileSync } from 'node:fs'
import type { CardPill } from '../../src/engine/card-pills.ts'
import { esc } from './site.ts'

export const PILLS_CSS = readFileSync(
  new URL('../../site/app/pills.css', import.meta.url),
  'utf8',
)
  .replace(/\/\*[^]*?\*\//g, '')
  .replace(/\s+/g, ' ')
  .trim()

// The commas are for screen readers, which would run the pills together.
export const pillsHtml = (pills: CardPill[]) =>
  `<p class="card-pills">${pills.map(({ kind, text }) => `<span class="card-pill" data-kind="${kind}">${esc(text)}</span>`).join('<span class="visually-hidden">, </span>')}</p>`
