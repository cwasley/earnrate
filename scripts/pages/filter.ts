// The search box the list pages share (/best/, /cards/, /bonus-rules): the
// box itself, what each row can be found by, and the one script that
// narrows the list.
import {
  cardIssuerPhrases,
  cardSearchWords,
  exactNames,
  plainNameWords,
  searchWords,
} from '../../src/engine/card-search.ts'
import { BRAND_LETTERS, brandOf } from '../../src/engine/other-names.ts'
import type { Card } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { esc } from './site.ts'

// The box starts hidden, so with scripts off the page is the full list and
// no box that does nothing.
export const filterBox = (
  label: string,
  placeholder: string,
  toggle: string | null = null,
) =>
  `<div class="filter" hidden>
        <label for="filter">${esc(label)}</label>
        <input id="filter" type="search" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false" />${
          toggle === null
            ? ''
            : `
        <label class="filter-toggle"><input id="filter-no-fx" type="checkbox" /> ${esc(toggle)}</label>`
        }
      </div>`

// The card index's one tap filter: rows marked `data-no-fx` stay shown.
export const NO_FOREIGN_FEE = 'No foreign transaction fee'

// A row's words for the box, lowercased: the script lowercases the query
// and looks for each of its words in here.
export const searchText = (words: string[]) => esc(searchWords(words).join(' '))

export { cardNames } from '../../src/engine/card-search.ts'

// A card's row is found by its names and its issuer's ("amex", "bofa").
export const cardSearchText = (
  catalog: Catalog,
  card: Card,
  shortName: (id: string) => string,
): string => esc(cardSearchWords(catalog, card, shortName).join(' '))

// The issuer phrases that name a card's row (`cardIssuerPhrases`), as its
// `data-by` attribute, and the words `data-q` lacks of its other names, and of
// its own without marks ("kohls"), as `data-also`, which the script reads only
// when no row has what was typed. `data-brand` holds the card's brand
// (`brandOf`: "amazon"), which finds the row once its start is typed, alone or
// with a `data-by` phrase, and `data-name` its short forms ("ba|ba visa"),
// which find it when one is exactly what was typed.
export const cardIssuerAttr = (
  catalog: Catalog,
  card: Card,
  shortName: (id: string) => string,
): string => {
  const q = cardSearchWords(catalog, card, shortName).join(' ')
  const also = plainNameWords(catalog, card)
    .filter((w) => !q.includes(w))
    .join(' ')
  const brand = brandOf(catalog, card)
  const exact = exactNames(catalog, card).join('|')
  return ` data-by="${esc(cardIssuerPhrases(catalog, card, shortName).join('|'))}"${also === '' ? '' : ` data-also="${esc(also)}"`}${brand === null ? '' : ` data-brand="${esc(brand.name)}"`}${exact === '' ? '' : ` data-name="${esc(exact)}"`}`
}

// Shows the rows ([data-q]) holding every word typed and the groups
// ([data-section]) with one. Once an issuer phrase from any row's [data-by]
// is typed in full, a row with [data-by] must list it too. On a list of cards,
// words that match no row are read again without filler ("card"), then in the
// cards' other names ([data-also]), as `cardMatchesTyped` does. It runs only
// in the page: nothing typed is sent or saved. Closing a category whose name
// was stuck to the top scrolls back to it, so the visitor isn't left far down
// the page.
export const FILTER_SCRIPT = `(() => {
  const input = document.getElementById('filter')
  const noFx = document.getElementById('filter-no-fx')
  const wrap = input.closest('.filter')
  const none = document.getElementById('no-match')
  const ask = none.querySelector('a[data-ask]')
  const list = document.querySelector('[data-filtered]')
  const all = list.parentElement.closest('details')
  const sections = [...list.querySelectorAll('[data-section]')]
  const rows = sections.flatMap((s) => [...s.querySelectorAll('[data-q]')])
  let wasOpen = null
  wrap.hidden = false
  new ResizeObserver(() => {
    list.style.setProperty('--stick', wrap.offsetHeight + 'px')
  }).observe(wrap)
  list.addEventListener('click', (e) => {
    const summary = e.target.closest('summary')
    const details = summary && summary.parentElement
    if (!details || !details.open) return
    if (details.getBoundingClientRect().top >= summary.getBoundingClientRect().top - 1) return
    details.addEventListener('toggle', () => summary.scrollIntoView({ block: 'start' }), { once: true })
  })
  let before = null
  const phrases = [...new Set([...list.querySelectorAll('[data-by]')].flatMap((el) => el.dataset.by.split('|')).filter((p) => p !== ''))]
  const asWords = (t) => ' ' + t.toLowerCase().replace(/\\./g, '').replace(/[^a-z0-9]+/g, ' ').trim() + ' '
  const apply = () => {
    const typed = input.value.trim()
    const q = typed.toLowerCase()
    const words = q.split(/\\s+/).filter((w) => w !== '')
    const spaced = asWords(typed)
    const asked = phrases.filter((p) => spaced.includes(' ' + p + ' '))
    const filler = /^(cards?|credit|the)$/
    const plain = words.filter((w) => !filler.test(w))
    const said = q.replace(/[.'\u2019]/g, '').replace(/\\+/g, ' plus ').split(/[^a-z0-9-]+/).filter((w) => w !== '' && !filler.test(w))
    const byIssuer = (el, also) => asked.length === 0 || el.dataset.by === undefined || asked.some((p) => el.dataset.by.split('|').includes(p) || also.includes(' ' + p + ' '))
    const own = (list) => (el) => list.every((w) => el.dataset.q.includes(w)) && byIssuer(el, '')
    const other = (el) => {
      const also = ' ' + (el.dataset.also || '') + ' '
      return said.length > 0 && said.every((w) => el.dataset.q.includes(w) || also.includes(' ' + w)) && byIssuer(el, also)
    }
    const cards = rows.some((el) => el.dataset.by !== undefined)
    const whole = q.replace(/[.'\u2019]/g, '').split(/[^a-z0-9]+/).filter((w) => w !== '').join(' ')
    const brandTyped = (el) => {
      if (el.dataset.brand === undefined) return false
      const by = el.dataset.by.split('|').sort((a, b) => b.length - a.length)
      const start = by.reduce((t, p) => t.replace(' ' + p + ' ', ' '), ' ' + whole + ' ').split(' ').filter((w) => w !== '' && !filler.test(w))
      return start.join('').length >= ${String(BRAND_LETTERS)} && el.dataset.brand.startsWith(start.join(' '))
    }
    const found = !cards || rows.some(own(words)) ? own(words) : plain.length > 0 && rows.some(own(plain)) ? own(plain) : other
    const matches = (el) => found(el) || brandTyped(el) || (whole !== '' && (el.dataset.name || '').split('|').includes(whole))
    const onlyNoFx = noFx !== null && noFx.checked
    const narrowed = q !== '' || onlyNoFx
    if (all) {
      if (narrowed && wasOpen === null) wasOpen = all.open
      if (narrowed) all.open = true
      else if (wasOpen !== null) {
        all.open = wasOpen
        wasOpen = null
      }
    }
    if (narrowed && before === null) before = sections.filter((s) => s.open)
    let total = 0
    for (const s of sections) {
      let shown = 0
      let stores = 0
      for (const el of s.querySelectorAll('[data-q]')) {
        const hit =
          matches(el) &&
          (!onlyNoFx || el.dataset.noFx !== undefined)
        el.hidden = !hit
        if (hit) shown++
        if (hit && el.dataset.store !== undefined) stores++
      }
      s.hidden = shown === 0
      const count = s.querySelector('.cat-count')
      if (count) count.textContent = narrowed ? stores + ' of ' + count.dataset.all : count.dataset.all
      if (s.tagName === 'DETAILS') s.open = narrowed ? shown > 0 : before !== null && before.includes(s)
      total += shown
    }
    if (!narrowed) before = null
    none.hidden = total > 0
    const first = none.hidden ? list : none
    const above = first.getBoundingClientRect().top - wrap.getBoundingClientRect().bottom
    if (above < 0) window.scrollBy({ top: above, behavior: 'instant' })
    if (ask) {
      ask.href = '/#best=' + encodeURIComponent(typed)
      ask.textContent = 'Ask earnrate.dev about \\u201c' + typed + '\\u201d'
    }
  }
  input.addEventListener('input', apply)
  if (noFx !== null) {
    noFx.addEventListener('change', apply)
    if (noFx.checked) apply()
  }
})()`

export const filterScript = () => `<script>${FILTER_SCRIPT}</script>`
