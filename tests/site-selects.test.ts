import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const files = (dir: string, ext: RegExp) =>
  readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => ext.test(f) && !f.includes('node_modules'))
    .map((f) => ({
      file: `${dir}/${f}`,
      text: readFileSync(path.join(ROOT, dir, f), 'utf8'),
    }))

const APP_CSS = readFileSync(path.join(ROOT, 'site/app/app.css'), 'utf8')
const SHARED = /^select \{([^}]*)\}/m.exec(APP_CSS)?.[1] ?? ''
const ARROW =
  /(?:^|[\s;{])(appearance|padding(?:-right|-inline(?:-end)?)?|background(?:-image|-position(?:-x)?|-repeat|-size)?)\s*:[^;{}]*!important/g

describe('every dropdown has the shared arrow', () => {
  test('the shared select rule draws the arrow at a fixed inset, clear of the text', () => {
    for (const rule of [
      'appearance: none !important',
      'padding-right: 30px !important',
      'background-image: var(--select-arrow) !important',
      'background-repeat: no-repeat !important',
      'background-position: right 10px center !important',
      'background-size: 12px 8px !important',
    ])
      expect(SHARED).toContain(rule)
  })

  test('no other rule can move the arrow or the space kept for it', () => {
    const css = [
      ...files('site', /\.css$/),
      ...files('site', /\.html$/),
      ...files('site', /\.tsx?$/),
      ...files('scripts/pages', /\.ts$/),
    ]
    const bad: string[] = []
    for (const { file, text } of css) {
      const rest = file === 'site/app/app.css' ? text.replace(SHARED, '') : text
      for (const m of rest.matchAll(ARROW)) bad.push(`${file}: ${m[0].trim()}`)
    }
    expect(bad).toEqual([])
  })

  test('every select is on a page that loads the shared rule', () => {
    const entries = files('site', /(^|\/)main\.tsx$/)
    const styled = entries
      .filter(({ text }) => /import '(\.\.\/app|\.)\/app\.css'/.test(text))
      .map(({ file }) => path.dirname(file))
    const bad: string[] = []
    for (const { file, text } of [
      ...files('site', /\.(tsx|html)$/),
      ...files('scripts/pages', /\.ts$/),
      {
        file: 'scripts/build-pages.ts',
        text: readFileSync(path.join(ROOT, 'scripts/build-pages.ts'), 'utf8'),
      },
    ])
      if (
        /<select\b/.test(text) &&
        !/\$\{SELECT_CSS\}/.test(text) &&
        !styled.some((dir) => file.startsWith(`${dir}/`))
      )
        bad.push(file)
    expect(styled.length).toBeGreaterThan(0)
    expect(bad).toEqual([])
  })

  test("every dropdown shows the site's focus ring, and none has its own", () => {
    expect(APP_CSS).toMatch(
      /^select:focus-visible \{\s*outline: 2px solid var\(--accent\);\s*outline-offset: 1px;\s*\}/m,
    )
    const own = [
      ...files('site', /\.css$/),
      ...files('site', /\.html$/),
    ].flatMap(({ file, text }) =>
      [...text.matchAll(/([^{}]*)\{[^}]*outline/g)]
        .map((m) => (m[1] ?? '').trim())
        .filter((sel) => /\bselect\b[^,]*:focus/.test(sel))
        .filter((sel) => sel !== 'select:focus-visible')
        .map((sel) => `${file}: ${sel}`),
    )
    expect(own).toEqual([])
  })
})
