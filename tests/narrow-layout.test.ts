import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { lineCount, MAX_NAME_LINES } from '../site/app/name-lines.ts'
import { ROOT } from './helpers.ts'

const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')
const rule = (css: string, selector: string) => {
  const start = css.indexOf(`${selector} {`)
  return start === -1 ? '' : css.slice(start, css.indexOf('}', start))
}

test('no grid column on the static pages is wider than a 320px phone', () => {
  const css = read('site/public/pages.css')
  for (const m of css.matchAll(/minmax\((\d+)px,/g))
    expect(Number(m[1]), m[0]).toBeLessThan(288)
})

test("a release's heading on /changes wraps rather than overflowing", () => {
  expect(rule(read('site/public/pages.css'), '.group summary')).toContain(
    'flex-wrap: wrap',
  )
})

test('a long unbroken search wraps in "What kind of place is ...?"', () => {
  expect(rule(read('site/app/app.css'), '.place-kinds > p')).toContain(
    'overflow-wrap: anywhere',
  )
})

test("a row's cost figure stays beside its name, which wraps between words", () => {
  const css = read('site/app/app.css')
  expect(css).not.toMatch(/\.rate\[data-cost\] \{[^}]*width: min-content/)
  for (const selector of [
    '.result-top',
    '.credit-pick .result-top',
    '.example-list li',
    '.keep-list .result-top',
  ])
    expect(
      css
        .split('\n}')
        .some(
          (block) =>
            block.trim().startsWith(`${selector} {`) &&
            block.includes('minmax(min-content, 1fr)'),
        ),
      selector,
    ).toBe(true)
  expect(css).not.toMatch(/grid-template-columns: auto (auto )?1fr auto/)
  expect(rule(css, '.rate')).toContain('white-space: nowrap')
})

test("a row's cost figure is the size of a rate, on one line, and goes under a name it would squeeze", () => {
  const css = read('site/app/app.css')
  const cost = rule(css, '.rate[data-cost]')
  expect(cost).not.toContain('font-size')
  expect(cost).not.toContain('white-space')
  expect(css).not.toMatch(/\.rate\[data-cost\] small \{/)
  expect(rule(css, '.example-list li[data-stack] > .rate')).toContain(
    'grid-row: 2',
  )
  expect(MAX_NAME_LINES).toBe(3)
})

test("a cheat sheet's cost is the size of its rates, on one line, and goes under a name it would squeeze", () => {
  const app = read('site/app/app.css')
  const cost = rule(app, '.sheet-rate[data-cost]')
  expect(cost).not.toContain('font-size')
  expect(cost).toContain('white-space: nowrap')
  expect(read('site/sheet/sheet.css')).not.toMatch(
    /\.sheet-rate\[data-cost\] \{[^}]*font-size/,
  )
  expect(rule(app, '.sheet-rows li[data-stack] > .sheet-rate')).toContain(
    'grid-row: 2',
  )
  expect(read('site/app/figure-stack.ts')).toContain('.sheet-rows li')
  expect(read('site/sheet/main.tsx')).toContain('stackFigures(root)')
})

test('a name counts its lines wrapped between words', () => {
  const measure = (t: string) => t.length * 10
  const words = 'Citi / AAdvantage Executive World Legend Mastercard'.split(' ')
  expect(lineCount(words, 100, measure)).toBe(6)
  expect(lineCount(words, 150, measure)).toBe(5)
  expect(lineCount(words, 220, measure)).toBe(3)
  expect(lineCount(['Savor'], 40, measure)).toBe(1)
  expect(lineCount([], 40, measure)).toBe(0)
})

test("a card's name on a static page breaks only between words", () => {
  expect(read('site/public/pages.css')).not.toContain('overflow-wrap: anywhere')
})

test("a card's name on /rate breaks only between words", () => {
  const css = read('site/rate/rate.css')
  expect(css).not.toContain('overflow-wrap: anywhere')
  expect(rule(css, '.rate-label')).toContain('overflow-wrap: break-word')
})

test("a credit's name in its tile breaks only between words", () => {
  const credit = rule(read('site/app/app.css'), '.credit-name')
  expect(credit).not.toContain('overflow-wrap: anywhere')
  expect(credit).toContain('overflow-wrap: break-word')
})
