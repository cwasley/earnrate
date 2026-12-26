import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

test('no button or link on the site is announced as a list item', () => {
  const site = path.join(ROOT, 'site')
  const wrong = readdirSync(site, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(tsx|ts|html)$/.test(f))
    .filter((f) =>
      /<(?:a|button)\b[^>]*\brole="listitem"/.test(
        readFileSync(path.join(site, f), 'utf8'),
      ),
    )
  expect(wrong).toEqual([])
})
