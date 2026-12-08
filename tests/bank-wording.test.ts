import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { categoryPages } from '../scripts/pages/categories.ts'
import { pageContext } from '../scripts/pages/context.ts'
import { loadCatalog } from '../src/data/load.ts'
import { ROOT } from './helpers.ts'
import { TODAY } from './golden/fixtures.ts'

const catalog = await loadCatalog()
const json = (file: string) =>
  JSON.parse(readFileSync(path.join(ROOT, file), 'utf8')) as Record<
    string,
    unknown
  >

describe('descriptions people read say bank, not issuer', () => {
  test("the category pages' titles and descriptions say bank", () => {
    const pages = categoryPages(
      pageContext(catalog, { today: TODAY, dataVersion: 'test' }),
      () => null,
      () => TODAY,
    )
    expect(pages.length).toBeGreaterThan(1)
    for (const page of pages) {
      const title = /<title>([^<]*)<\/title>/.exec(page.html)?.[1] ?? ''
      const description =
        /<meta name="description" content="([^"]*)"/.exec(page.html)?.[1] ?? ''
      expect(title, page.path).not.toBe('')
      expect(description, page.path).not.toBe('')
      expect(`${title} ${description}`, page.path).not.toMatch(/issuer/i)
    }
  })

  test("the site's app manifest and the Claude Desktop extension's description say bank", () => {
    const site = json('site/public/manifest.webmanifest')
    expect(site['description']).toContain("each bank's own terms")
    expect(site['description']).not.toMatch(/issuer/i)
    const mcpb = json('mcpb/manifest.json')
    expect(mcpb['long_description']).toContain("the bank's own terms")
    expect(mcpb['long_description']).not.toMatch(/issuer/i)
  })
})
