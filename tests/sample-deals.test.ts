import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { normalizeMerchantName } from '../src/merchants/resolve.ts'
import { MOVE_POLICY } from '../site/app-links.ts'
import preview, { type PreviewEnv } from '../site/preview-worker.ts'
import { ROOT } from './helpers.ts'

const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')
const page = read('site/sample-deals.html')
const body = page.slice(page.indexOf('<body>'))
const words = body
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/\s+/g, ' ')
const stores = [...body.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1] ?? '')

describe('/sample-deals', () => {
  test('says first that nothing on it is real', () => {
    expect(words.trim()).toMatch(
      /^Sample deals For trying Deals in the earnrate iPhone app\. The stores are made up, and nothing here is a real offer\./,
    )
  })

  test('counts its deals, each with a store, an amount and whether it is added', () => {
    const rows = body.split('<li>').slice(1)
    expect(rows).toHaveLength(stores.length)
    expect(body).toContain(`<h2>All deals (${String(rows.length)})</h2>`)
    for (const row of rows) {
      expect(row).toMatch(/<p>[^<]*(?:\d%|\$\d+) back<\/p>/)
      expect(row).toMatch(/<p>(?:Added|Not added)<\/p>/)
    }
  })

  test('names no bank, and no store earnrate knows', async () => {
    const catalog = await loadCatalog()
    expect(words).not.toMatch(
      /chase|u\.?s\.? ?bank|amex|american express|citi|capital one|bank of america|wells fargo|discover|barclays/i,
    )
    const known = new Set(
      [...catalog.merchants.seed, ...catalog.merchants.overrides].flatMap((m) =>
        [m.name, ...m.aliases].map(normalizeMerchantName),
      ),
    )
    for (const store of stores)
      expect(known.has(normalizeMerchantName(store)), store).toBe(false)
  })

  test('runs no script and is sent with a policy that lets nothing leave', async () => {
    expect(page).not.toMatch(/<script|\son[a-z]+=|<form|<input|https?:/i)
    expect(read('site/public/_headers')).toContain(
      `\n/sample-deals\n  Content-Security-Policy: ${MOVE_POLICY}\n  Cache-Control: no-transform\n  X-Robots-Tag: noindex\n`,
    )
    const env = {
      ASSETS: { fetch: () => Promise.resolve(new Response(page)) },
    } as unknown as PreviewEnv
    const sent = await preview.fetch(
      new Request('https://preview.earnrate.dev/sample-deals'),
      env,
    )
    expect(sent.headers.get('content-security-policy')).toBe(MOVE_POLICY)
    expect(sent.headers.get('cache-control')).toBe('no-transform')
  })

  test('is noindex, and nothing on the site leads to it', () => {
    expect(page).toContain('<meta name="robots" content="noindex, nofollow" />')
    expect(read('site/vite.config.ts')).toContain('/sample-deals.html`')
    const files = ['site', 'scripts', 'src'].flatMap((dir) =>
      readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.(ts|tsx|js|html|css|json|yaml)$|association$/.test(f))
        .map((f) => path.join(dir, f)),
    )
    expect(files.filter((f) => read(f).includes('sample-deals'))).toEqual([
      'site/preview-worker.ts',
      'site/vite.config.ts',
    ])
  })
})
