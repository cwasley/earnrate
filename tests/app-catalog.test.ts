import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  appChanges,
  CATALOG_FILE_FORMAT,
  CATALOG_VERSION_FILE,
  catalogFilePath,
  compareDataVersions,
  parseCatalogFile,
  parseCatalogVersion,
  type CatalogFile,
} from '../src/data/catalog-file.ts'
import { catalogFile, loadCatalog } from '../src/data/load.ts'
import worker from '../site/worker.ts'
import { CardSchema } from '../src/schema/card.ts'

const ROOT = path.join(import.meta.dirname, '..')
const run = promisify(execFile)

let file: CatalogFile

beforeAll(async () => {
  file = await catalogFile()
})

const copy = (): CatalogFile => structuredClone(file)

describe("the iPhone app's card data download", () => {
  test('is the data as written, at data/VERSION', async () => {
    const version = (
      await readFile(path.join(ROOT, 'data/VERSION'), 'utf8')
    ).trim()
    expect(file.version).toBe(version)
    expect(file.format).toBe(CATALOG_FILE_FORMAT)
    const parsed = parseCatalogFile(JSON.parse(JSON.stringify(file)))
    expect(parsed.version).toBe(version)
    const {
      perks,
      protections,
      travelSites,
      taxPayments,
      billPrices,
      countryCurrencies,
      ports,
      costcoTravel,
      cruiseLines,
      purchaseTerms,
      territories,
      ...rest
    } = await loadCatalog()
    expect(parsed.catalog).toEqual({
      ...rest,
      cards: rest.cards.map((c) => ({
        ...c,
        // Counted from data/perks.yaml, which isn't downloaded.
        credits: c.credits.filter((x) => x.id !== 'bilt-cash'),
        evidence: c.evidence.filter((e) => e.rule !== 'applications_closed'),
      })),
    })
    expect(billPrices?.prices.length).toBeGreaterThan(0)
    expect(perks?.perks.length).toBeGreaterThan(0)
    expect(perks?.fee_baseline?.cards.length).toBeGreaterThan(0)
    expect(protections?.car_rental.length).toBeGreaterThan(0)
    expect(travelSites?.length).toBeGreaterThan(0)
    expect(taxPayments?.processors.length).toBeGreaterThan(0)
    expect(countryCurrencies?.currencies.EC).toBe('USD')
    expect(countryCurrencies?.currencies).not.toHaveProperty('HT')
    expect(countryCurrencies?.currencies).not.toHaveProperty('IO')
    expect(ports?.length).toBeGreaterThan(0)
    expect(costcoTravel?.merchant).toBe('costco-travel')
    expect(cruiseLines?.length).toBeGreaterThan(0)
    expect(purchaseTerms?.cash_like.terms.length).toBeGreaterThan(0)
    expect(territories?.us_purchases.length).toBeGreaterThan(0)
  })

  test("leaves out quotes for a closing day, which installed apps' integrity rules refuse", () => {
    const quotes = file.data.cards.flatMap(
      (c) => (c as { evidence?: { rule: string }[] }).evidence ?? [],
    )
    expect(quotes.length).toBeGreaterThan(0)
    expect(quotes.map((e) => e.rule)).not.toContain('applications_closed')
  })

  test("leaves out data/perks.yaml, whose fields an installed app's schemas don't know", () => {
    expect(Object.keys(file.data)).not.toContain('perks')
    expect(JSON.stringify(file.data)).not.toMatch(
      /"any_card"|"pay_with_card"|"fee_baseline"|"card_perks"|"brand_prices"/,
    )
  })

  test('leaves out data/protections.yaml the same way', () => {
    expect(Object.keys(file.data)).not.toContain('protections')
    expect(JSON.stringify(file.data)).not.toMatch(/"cell_phone"|"car_rental"/)
  })

  test('leaves out data/travel-sites.yaml the same way', () => {
    expect(Object.keys(file.data)).not.toContain('travelSites')
    expect(JSON.stringify(file.data)).not.toMatch(/"books"|"prepaid"/)
  })

  test('leaves out data/tax-payments.yaml the same way', () => {
    expect(Object.keys(file.data)).not.toContain('taxPayments')
    expect(JSON.stringify(file.data)).not.toMatch(
      /"processors"|"commercial_card"/,
    )
  })

  test('leaves out data/bill-prices.yaml the same way', () => {
    expect(Object.keys(file.data)).not.toContain('billPrices')
    expect(JSON.stringify(file.data)).not.toMatch(/"prices"/)
  })

  test('leaves out data/ports.yaml and data/costco-travel.yaml the same way', () => {
    expect(Object.keys(file.data)).not.toContain('ports')
    expect(Object.keys(file.data)).not.toContain('costcoTravel')
    expect(JSON.stringify(file.data)).not.toMatch(/"cococay"|"shop_card_days"/)
  })

  test('leaves out data/cruise-lines.yaml the same way', () => {
    expect(Object.keys(file.data)).not.toContain('cruiseLines')
    expect(JSON.stringify(file.data)).not.toMatch(/"billed_in"|"ship_currency"/)
  })

  test('leaves out data/purchase-terms.yaml the same way', () => {
    expect(Object.keys(file.data)).not.toContain('purchaseTerms')
    expect(JSON.stringify(file.data)).not.toMatch(
      /"cash_like"|"bonus_leaves_out"/,
    )
  })

  test('leaves out data/territories.yaml the same way', () => {
    expect(Object.keys(file.data)).not.toContain('territories')
    expect(JSON.stringify(file.data)).not.toMatch(
      /"us_purchases"|"fee_only_in_foreign_currency"/,
    )
  })

  test("leaves out welcome offer end-date changes, which installed apps' engines word as an offer change", async () => {
    const changes = JSON.stringify(file.data.changes)
    expect(changes).not.toMatch(/"welcome_offer\.valid_to"/)
    expect(changes).toMatch(/"td-bank-nordstrom-visa"/)
    const written = JSON.stringify(
      (await loadCatalog()).cards.find(
        (c) => c.id === 'navy-federal-cash-rewards',
      ),
    )
    expect(written).toMatch(/"valid_to":"2027-01-03"/)
    expect(
      appChanges([
        {
          version: '2026.12.04.1',
          date: '2026-12-04',
          changes: [{ cause: 'issuer', field: 'welcome_offer.valid_to' }],
        },
        {
          version: '2026.12.04',
          date: '2026-12-04',
          changes: [
            { cause: 'issuer', field: 'welcome_offer.valid_to' },
            { cause: 'issuer', field: 'annual_fee' },
          ],
        },
      ]),
    ).toEqual([
      {
        version: '2026.12.04',
        date: '2026-12-04',
        changes: [{ cause: 'issuer', field: 'annual_fee' }],
      },
    ])
  })

  test('refuses a file this engine reads differently', () => {
    expect(() => parseCatalogFile({ ...copy(), format: 2 })).toThrow(
      /Unknown catalog format 2/,
    )
    const missing = copy()
    missing.data.cards.push(structuredClone(missing.data.cards[0]))
    expect(() => parseCatalogFile(missing)).toThrow(/duplicate card id/)
    expect(() => parseCatalogFile({ ...copy(), version: 'latest' })).toThrow()
  })

  test("reads a card with a field this engine doesn't know as the card without it", () => {
    const added = copy()
    added.data.cards = added.data.cards.map((card, i) => ({
      ...(card as object),
      new_field: { kind: 'lounge', amount: 5 },
      ...(i === 0 ? { another_field: [1, 2] } : {}),
    }))
    expect(parseCatalogFile(added)).toEqual(parseCatalogFile(copy()))
  })

  test('the card fields iPhone 1.5.3 knows are the card fields earnrate writes', () => {
    expect(
      Object.keys(CardSchema.shape),
      "A card field added reaches iPhone 1.5.3 and later as if it weren't there (1.5.2 and earlier refuse the release). If an answer would be wrong without it, because it replaces, moves or qualifies a field listed here, or a field is removed or renamed, raise CATALOG_FILE_FORMAT instead. Then update this list.",
    ).toEqual([
      'id',
      'name',
      'short_name',
      'color',
      'issuer',
      'network',
      'only_at',
      'currency',
      'last_verified',
      'verified_by',
      'offer_checked',
      'source_urls',
      'base_rate',
      'business',
      'applications_closed',
      'annual_fee',
      'first_year_fee',
      'foreign_transaction_fee',
      'welcome_offer',
      'requires_membership',
      'pools_into',
      'caps',
      'choices',
      'rules',
      'milestones',
      'intro_rates',
      'credits',
      'free_nights',
      'yearly_points',
      'evidence',
      'rates_note',
      'todo',
    ])
    expect(CATALOG_FILE_FORMAT).toBe(1)
  })

  test("still refuses a card it would misread, a wrong type, a nested field it doesn't know and broken data", () => {
    const at = (
      index: number,
      change: (
        card: Record<string, unknown>,
      ) => Record<string, unknown> | undefined,
    ) => {
      const next = copy()
      const card = structuredClone(next.data.cards[index]) as Record<
        string,
        unknown
      >
      next.data.cards[index] = change(card) ?? card
      return next
    }
    const withRules = file.data.cards.findIndex(
      (c) => (c as { rules?: unknown[] }).rules?.length,
    )
    const withFee = file.data.cards.findIndex(
      (c) => typeof (c as { annual_fee?: unknown }).annual_fee === 'number',
    )
    const rename =
      (from: string, to: string) => (card: Record<string, unknown>) => {
        const { [from]: value, ...rest } = card
        return { ...rest, [to]: value }
      }
    expect(
      () => parseCatalogFile(at(0, rename('issuer', 'issuer_id'))),
      'a required field renamed',
    ).toThrow(/cards\[0\]/)
    expect(
      () => parseCatalogFile(at(withRules, rename('rules', 'earning_rules'))),
      'a field with a default renamed',
    ).toThrow(/evidence: unknown rule/)
    expect(
      () =>
        parseCatalogFile(
          at(withFee, (card) => {
            card.annual_fee = String(card.annual_fee)
          }),
        ),
      'a known field of another type',
    ).toThrow(new RegExp(`cards\\[${String(withFee)}\\]`))
    expect(
      () =>
        parseCatalogFile(
          at(withRules, (card) => {
            const [rule] = card.rules as Record<string, unknown>[]
            if (rule) rule.new_field = 1
          }),
        ),
      "a field this engine doesn't know inside a rule",
    ).toThrow(new RegExp(`cards\\[${String(withRules)}\\]`))
    expect(
      () =>
        parseCatalogFile(
          at(0, (card) => {
            card['New Field'] = 1
          }),
        ),
      "a key that isn't a field's name",
    ).toThrow(/cards\[0\]/)
    expect(
      () =>
        parseCatalogFile(
          at(withRules, (card) => {
            card.new_field = 1
            card.evidence = []
          }),
        ),
      'an integrity rule broken beside a new field',
    ).toThrow(/The card data has problems/)
    const file2 = copy()
    ;(file2.data as Record<string, unknown>).lounges = []
    expect(() => parseCatalogFile(file2)).toThrow(/catalog file/)
    expect(() => parseCatalogFile({ ...copy(), extra: 1 })).toThrow(
      /catalog file/,
    )
  })

  test('newer data versions sort later', () => {
    expect(compareDataVersions('2026.11.17.2', '2026.11.17')).toBeGreaterThan(0)
    expect(compareDataVersions('2026.11.17', '2026.11.17.1')).toBeLessThan(0)
    expect(compareDataVersions('2026.12.01', '2026.11.30.4')).toBeGreaterThan(0)
    expect(compareDataVersions('2026.11.17.2', '2026.11.17.2')).toBe(0)
  })

  test('only shipped builds with both cruise restrictions get the full file at the shared URL', async () => {
    const path = `/${catalogFilePath(file.version)}`
    const full = `/app/catalog/${file.version}.full.json`
    const fetch = (request: Request) =>
      Promise.resolve(new Response(new URL(request.url).pathname))
    for (const build of ['77', '78', '79', '80', '81', '82', '800', '']) {
      const agent = build
        ? `earnrate/${build} CFNetwork/3896.200.61 Darwin/27.3.0`
        : ''
      const response = await worker.fetch(
        new Request(`https://earnrate.dev${path}`, {
          headers: { 'user-agent': agent },
        }),
        { ASSETS: { fetch } },
      )
      expect(await response.text(), agent).toBe(
        ['78', '79', '80', '81', '82'].includes(build) ? full : path,
      )
      expect(response.headers.get('cache-control')).toContain('no-store')
    }
  })

  test('a catalog the site does not have yet is never cached as missing', async () => {
    const cached = 'public, max-age=31536000, immutable'
    const ask = async (status: number) => {
      const response = await worker.fetch(
        new Request(
          `https://earnrate.dev/app/catalog/${file.version}.full.json`,
        ),
        {
          ASSETS: {
            fetch: () =>
              Promise.resolve(
                new Response(status === 304 ? null : 'body', {
                  status,
                  headers: { 'cache-control': cached, etag: '"a"' },
                }),
              ),
          },
        },
      )
      expect(response.status).toBe(status)
      expect(response.headers.get('etag')).toBe('"a"')
      return response.headers.get('cache-control')
    }
    expect(await ask(404)).toBe('no-store')
    expect(await ask(200)).toBe(cached)
    expect(await ask(304)).toBe(cached)
  })

  test('yarn site:build writes it and its version to /app/, cached briefly', async () => {
    const out = await mkdtemp(path.join(tmpdir(), 'earnrate-app-'))
    const news = path.join(out, 'no-news.yaml')
    await writeFile(news, '[]\n')
    try {
      await run(process.execPath, ['scripts/build-app-catalog.ts'], {
        cwd: ROOT,
        env: {
          ...process.env,
          EARNRATE_PAGES_OUT: out,
          EARNRATE_APP_NEWS: news,
        },
      })
      const written = JSON.parse(
        await readFile(path.join(out, catalogFilePath(file.version)), 'utf8'),
      ) as unknown
      const royal = 'bank-of-america-royal-one'
      const plus = 'bank-of-america-royal-one-plus'
      const carnival = 'barclays-carnival-rewards-mastercard'
      const legacy = parseCatalogFile(written).catalog
      const current = JSON.parse(
        await readFile(
          path.join(out, `app/catalog/${file.version}.full.json`),
          'utf8',
        ),
      ) as unknown
      expect(current).toEqual(JSON.parse(JSON.stringify(file)))
      const cards = parseCatalogFile(current).catalog.cards
      const cruise = [royal, plus, carnival]
      const ids = cards.map((c) => c.id)
      expect(ids).toEqual(expect.arrayContaining(cruise))
      expect(legacy.cards.map((c) => c.id)).toEqual(
        ids.filter((id) => !cruise.includes(id)),
      )
      const configured = JSON.parse(
        await readFile(path.join(ROOT, 'site/app-off.json'), 'utf8'),
      ) as string[]
      const version = parseCatalogVersion(
        JSON.parse(
          await readFile(path.join(out, CATALOG_VERSION_FILE), 'utf8'),
        ),
      )
      expect(version).toEqual({
        format: file.format,
        version: file.version,
        ...(configured.length > 0 ? { off: configured } : {}),
      })
    } finally {
      await rm(out, { recursive: true, force: true })
    }
    const pkg = await readFile(path.join(ROOT, 'package.json'), 'utf8')
    expect(pkg).toMatch(
      /"site:build": "[^"]*node scripts\/build-app-catalog\.ts/,
    )
  })

  test('publishes the configured off list and rejects unknown keys', async () => {
    const out = await mkdtemp(path.join(tmpdir(), 'earnrate-app-off-'))
    const news = path.join(out, 'no-news.yaml')
    const off = path.join(out, 'off.json')
    const build = () =>
      run(process.execPath, ['scripts/build-app-catalog.ts'], {
        cwd: ROOT,
        env: {
          ...process.env,
          EARNRATE_PAGES_OUT: out,
          EARNRATE_APP_NEWS: news,
          EARNRATE_APP_OFF: off,
        },
      })
    try {
      await writeFile(news, '[]\n')
      const readVersion = async () =>
        JSON.parse(
          await readFile(path.join(out, CATALOG_VERSION_FILE), 'utf8'),
        ) as Record<string, unknown>
      await writeFile(off, '[]\n')
      await build()
      expect(await readVersion()).not.toHaveProperty('off')
      await writeFile(off, '["watchHere"]\n')
      await build()
      const written = await readVersion()
      expect(written.off).toEqual(['watchHere'])
      expect(parseCatalogVersion(written).off).toEqual(['watchHere'])
      expect(() => parseCatalogVersion({ ...written, future: 1 })).toThrow(
        /future/,
      )
      await writeFile(off, '["watchHree"]\n')
      await expect(build()).rejects.toThrow(
        /lockScreen.*watchHere.*watchPurchases.*nudgeUsed/,
      )
    } finally {
      await rm(out, { recursive: true, force: true })
    }
  })

  test.each(['site/CLAUDE.md', 'scripts/CLAUDE.md'])(
    '%s documents the off list limits and rollout timing',
    async (file) => {
      const docs = await readFile(path.join(ROOT, file), 'utf8')
      const instructions = docs
        .split('\n')
        .find((line) => line.includes('site/app-off.json'))
      expect(instructions).toMatch(/can only turn features off/)
      expect(instructions).toMatch(/when opened, at most once every 24 hours/)
      expect(instructions).toMatch(/cached for 5 minutes/)
    },
  )

  test('the version file is cached briefly, each release for good', async () => {
    const text = await readFile(path.join(ROOT, 'site/public/_headers'), 'utf8')
    const blocks = new Map<string, string[]>()
    let current: string[] = []
    for (const line of text.split('\n')) {
      if (line.startsWith('/')) blocks.set(line.trim(), (current = []))
      else if (line.startsWith('  ')) current.push(line.trim())
    }
    expect(blocks.get(`/${CATALOG_VERSION_FILE}`)).toEqual([
      'Cache-Control: public, max-age=300',
    ])
    expect(catalogFilePath(file.version)).toBe(
      `app/catalog/${file.version}.json`,
    )
    expect(blocks.get('/app/catalog/*')).toEqual([
      'Cache-Control: public, max-age=31536000, immutable',
    ])
    expect(blocks.get('/app/*')).toEqual(['X-Robots-Tag: noindex'])
    // Only one rule sets each file's caching.
    const caching = [...blocks].filter(
      ([p, h]) =>
        p.startsWith('/app/') && h.some((x) => x.startsWith('Cache-Control')),
    )
    expect(caching.map(([p]) => p)).toEqual([
      `/${CATALOG_VERSION_FILE}`,
      '/app/catalog/*',
    ])
  })

  test('the privacy page says what the app downloads and that it sends nothing else', async () => {
    const privacy = (
      await readFile(path.join(ROOT, 'site/privacy.html'), 'utf8')
    ).replace(/\s+/g, ' ')
    expect(privacy).toContain('earnrate.dev/app/')
    expect(privacy).toContain('sends nothing else')
  })
})
