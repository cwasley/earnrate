import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { MAX_RULES, withAssetRules } from '../scripts/asset-headers.ts'
import { ROOT } from './helpers.ts'

const LONG = '  Cache-Control: public, max-age=31536000, immutable\n'
const HEADERS = `# About the files.\n/*\n  X-Test: all\n\n/assets/*\n${LONG}\n/app/*\n  X-Test: app\n`
const names = (count: number) =>
  Array.from(
    { length: count },
    (_, i) => `chunk-${String(i).padStart(8, '0')}.js`,
  )

test('each built file gets the rule, and the rest of the file stays as it was', () => {
  expect(withAssetRules(HEADERS, ['b-12345678.css', 'a-_2-45678.js'])).toEqual({
    text: `# About the files.\n/*\n  X-Test: all\n\n/assets/a-_2-45678.js\n${LONG}/assets/b-12345678.css\n${LONG}\n/app/*\n  X-Test: app\n`,
    rules: 4,
  })
})

test("the site's own _headers leaves no rule a missing file would match", async () => {
  const source = await readFile(path.join(ROOT, 'site/public/_headers'), 'utf8')
  const { text } = withAssetRules(source, ['app-12345678.js'])
  expect(text).toContain(`\n/assets/app-12345678.js\n${LONG}`)
  expect(text.replace('/assets/app-12345678.js', '/assets/*')).toBe(source)
  expect(text.match(/^\/assets\/.*/gm)).toEqual(['/assets/app-12345678.js'])
})

test('the build stops before Cloudflare would drop rules', () => {
  const most = MAX_RULES - 2
  expect(withAssetRules(HEADERS, names(most)).rules).toBe(MAX_RULES)
  expect(MAX_RULES).toBeLessThan(100)
  expect(() => withAssetRules(HEADERS, names(most + 1))).toThrow(
    `${String(MAX_RULES + 1)} rules`,
  )
})

test('the build stops on input it would write wrong rules for', () => {
  expect(() => withAssetRules(HEADERS, [])).toThrow('no built files')
  expect(() => withAssetRules(HEADERS, ['app.js'])).toThrow('app.js')
  expect(() => withAssetRules('/*\n  X-Test: all\n', names(1))).toThrow(
    '/assets/*',
  )
})

test('the rules are written after every build step, and before the previous files are copied in', async () => {
  const { scripts } = JSON.parse(
    await readFile(path.join(ROOT, 'package.json'), 'utf8'),
  ) as { scripts: Record<string, string> }
  expect(scripts['site:build']).toMatch(/&& node scripts\/asset-headers\.ts$/)
  expect(scripts['site:deploy']).toMatch(
    /^yarn site:build && node scripts\/keep-old-assets\.ts && /,
  )
  expect(scripts['site:preview']).toContain('yarn site:build && ')
})
