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
