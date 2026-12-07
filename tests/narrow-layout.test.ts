import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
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

test("a card's name on a static page breaks only between words", () => {
  expect(read('site/public/pages.css')).not.toContain('overflow-wrap: anywhere')
})

test("a card's name on /rate breaks only between words", () => {
  const css = read('site/rate/rate.css')
  expect(css).not.toContain('overflow-wrap: anywhere')
  expect(rule(css, '.rate-label')).toContain('overflow-wrap: break-word')
})
