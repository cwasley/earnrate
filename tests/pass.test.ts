import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Resvg } from '@resvg/resvg-wasm'
import { unzipSync } from 'fflate'
import forge from 'node-forge'
import { beforeAll, describe, expect, test } from 'vitest'
import { makePassWorker, type PassEnv } from '../pass/src/app.ts'
import {
  PASS_NAME_MAX,
  passContents,
  plainLabel,
  type PassWallet,
} from '../pass/src/pass.ts'
import { makeRenderer } from '../pass/src/render.ts'
import { cardFit, STRIP, stripSvg } from '../pass/src/strip.ts'
import { loadCatalog } from '../src/data/load.ts'
import { cheatSheet } from '../src/engine/cheat-sheet.ts'
import { pct } from '../src/engine/text.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { useCatalog, walletPass } from '../ios/engine/entry.ts'

const ROOT = path.join(import.meta.dirname, '..')
const IDENTITY = {
  passTypeIdentifier: 'pass.dev.earnrate.test',
  teamIdentifier: 'TEAM123456',
}
const WALLET: PassWallet = {
  memberships: [],
  cards: [
    { id: 'amex-gold' },
    { id: 'chase-sapphire-preferred', checkout_label: 'Blue card' },
    { id: 'chase-freedom-flex' },
    { id: 'citi-double-cash' },
  ],
}

let catalog: Catalog
let env: PassEnv
let images: Record<string, Uint8Array>
let certPem: string
let renderPng: ReturnType<typeof makeRenderer>

beforeAll(async () => {
  catalog = await loadCatalog()
  const keys = forge.pki.rsa.generateKeyPair(1024)
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = '01'
  cert.validity.notBefore = new Date(Date.now() - 86_400_000)
  cert.validity.notAfter = new Date(Date.now() + 86_400_000)
  const subject = [{ name: 'commonName', value: 'earnrate pass test' }]
  cert.setSubject(subject)
  cert.setIssuer(subject)
  cert.sign(keys.privateKey, forge.md.sha256.create())
  certPem = forge.pki.certificateToPem(cert)
  env = {
    PASS_TYPE_ID: IDENTITY.passTypeIdentifier,
    TEAM_ID: IDENTITY.teamIdentifier,
    PASS_CERT_PEM: certPem,
    PASS_KEY_PEM: forge.pki.privateKeyToPem(keys.privateKey),
    WWDR_PEM: certPem,
  }
  const fonts = await Promise.all(
    ['Inter_400Regular.ttf', 'Inter_600SemiBold.ttf', 'Inter_700Bold.ttf'].map(
      async (f) =>
        new Uint8Array(
          await readFile(
            path.join(ROOT, 'node_modules/@expo-google-fonts/inter', f),
          ),
        ),
    ),
  )
  renderPng = makeRenderer(
    await readFile(
      path.join(ROOT, 'node_modules/@resvg/resvg-wasm/index_bg.wasm'),
    ),
    fonts,
  )
  const dir = path.join(ROOT, 'pass/assets')
  images = Object.fromEntries(
    await Promise.all(
      (await readdir(dir)).map(
        async (f) =>
          [f, new Uint8Array(await readFile(path.join(dir, f)))] as const,
      ),
    ),
  )
})

const post = (
  worker: ReturnType<typeof makePassWorker>,
  form: Record<string, string>,
  e: PassEnv = env,
) =>
  worker.fetch(
    new Request('https://pass.earnrate.dev/', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
    }),
    e,
  )

const worker = () =>
  makePassWorker({
    catalog,
    images,
    renderPng,
    now: () => new Date('2026-11-03T20:00:00Z'),
  })

describe('the cheat-sheet pass', () => {
  test('its strip and fields come from the cheat sheet for those cards', () => {
    const { pass, strip } = passContents(
      catalog,
      WALLET,
      '2026-11-03',
      IDENTITY,
      'serial-1',
    )
    const sheet = cheatSheet(
      catalog,
      WalletSchema.parse({ cards: WALLET.cards }),
      '2026-11-03',
    )
    expect(strip.map((r) => r.label)).toEqual([
      'Groceries',
      'Dining',
      'Gas',
      'Amazon',
      'Costco',
      'Everything else',
    ])
    const groceries = sheet.rows.find((r) => r.label === 'Groceries')
    expect(strip[0]).toEqual({
      label: 'Groceries',
      card: 'Amex Gold',
      rate: pct(groceries?.effectiveReturnPct ?? 0),
    })
    expect(strip.find((r) => r.label === 'Costco')?.card).toBe('Blue card')
    expect(strip.find((r) => r.label === 'Gas')?.card).toBe('Blue card')
    const card = pass.storeCard as {
      headerFields: { value: string }[]
      secondaryFields: { label: string; value: string }[]
      auxiliaryFields: { label: string; value: string }[]
      backFields: { key: string; label: string; value: string }[]
    }
    expect(card.headerFields[0]?.value).toBe('Q4 2026')
    expect(card.secondaryFields[0]?.value).toBe(
      'Activate Freedom Flex by Dec 14',
    )
    expect(card.auxiliaryFields[0]?.value).toBe('Dec 31, 2026')
    expect(card.backFields.map((f) => f.label)).toContain('Streaming (Netflix)')
    expect(card.backFields.find((f) => f.key === 'refresh')?.value).toContain(
      'https://earnrate.dev/#wallet',
    )
    expect(pass.expirationDate).toBe('2026-12-31T23:59:59-10:00')
    expect(pass).toMatchObject({ ...IDENTITY, serialNumber: 'serial-1' })
    expect(pass).not.toHaveProperty('barcodes')
  })

  test('every card and checkout label fits the strip at full size', () => {
    for (const card of catalog.cards) {
      const { strip } = passContents(
        catalog,
        { memberships: [], cards: [{ id: card.id }] },
        '2026-11-03',
        IDENTITY,
        'serial',
      )
      for (const row of strip)
        expect(row.card.length, card.id).toBeLessThanOrEqual(PASS_NAME_MAX)
    }
    const { strip } = passContents(
      catalog,
      {
        memberships: [],
        cards: [
          {
            id: 'amex-gold',
            checkout_label: 'My everyday gold card for food and groceries',
          },
          { id: 'citi-aadvantage-platinum-select' },
        ],
      },
      '2026-11-03',
      IDENTITY,
      'serial',
    )
    expect(strip.find((r) => r.label === 'Dining')?.card).toBe('Amex Gold')
    expect(strip.map((r) => r.card)).not.toContain(
      'My everyday gold card for food and groceries',
    )
  })

  test('the strip escapes text and never lets a name reach the rate', () => {
    const svg = stripSvg([{ label: 'Dining', card: 'A & <B>', rate: '4%' }])
    expect(svg).toContain('A &#38; &#60;B&#62;')
    expect(svg).toMatch(/font-size="15" font-weight="600"[^>]*>A &#38;/)
    expect(cardFit('Sapphire Preferred')).toBe('Sapphire Preferred')
    expect(cardFit('An unusually long name that would hit the rate')).toMatch(
      /^.{25}…$/,
    )
  })

  test("no card name runs into a brand-only card's figure on the strip, at the fonts the Worker draws with", async () => {
    await renderPng(stripSvg([]), STRIP.width)
    const fonts = await Promise.all(
      ['Inter_600SemiBold.ttf', 'Inter_700Bold.ttf'].map(
        async (f) =>
          new Uint8Array(
            await readFile(
              path.join(ROOT, 'node_modules/@expo-google-fonts/inter', f),
            ),
          ),
      ),
    )
    const width = (text: string, weight: number) =>
      new Resvg(
        `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="40"><text x="0" y="20" font-family="Inter" font-size="15" font-weight="${String(weight)}">${text.replace(/&/g, '&#38;')}</text></svg>`,
        {
          font: {
            fontBuffers: fonts,
            loadSystemFonts: false,
            defaultFontFamily: 'Inter',
          },
        },
      ).getBBox()?.width ?? 0
    const brandOnly = new Set(catalog.perks?.brand_only?.map((b) => b.currency))
    const rows = catalog.cards
      .filter((c) => brandOnly.has(c.currency))
      .flatMap(
        (card) =>
          passContents(
            catalog,
            { memberships: [], cards: [{ id: card.id }] },
            '2026-12-14',
            IDENTITY,
            'serial',
          ).strip,
      )
      .filter((r) => r.rate.includes(' only'))
    expect(rows.map((r) => r.rate)).toContain('2% · Nordstrom only')
    // The card column starts at 122 and the rate ends 14 in from the edge.
    const room = STRIP.width - 14 - 122
    for (const r of rows)
      expect(
        width(cardFit(r.card, r.rate), 600) + 6 + width(r.rate, 700),
        `${r.card} · ${r.rate}`,
      ).toBeLessThanOrEqual(room)
  })

  test('the Worker returns a signed .pkpass whose manifest matches its files', async () => {
    const res = await post(worker(), {
      wallet: JSON.stringify(WALLET),
      date: '2026-11-03',
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/vnd.apple.pkpass')
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()))
    expect(Object.keys(files).sort()).toEqual(
      [
        'icon.png',
        'icon@2x.png',
        'icon@3x.png',
        'logo.png',
        'logo@2x.png',
        'logo@3x.png',
        'manifest.json',
        'pass.json',
        'signature',
        'strip.png',
        'strip@2x.png',
        'strip@3x.png',
      ].sort(),
    )
    const manifest = JSON.parse(
      new TextDecoder().decode(files['manifest.json']),
    ) as Record<string, string>
    for (const [name, hash] of Object.entries(manifest)) {
      const digest = await crypto.subtle.digest(
        'SHA-1',
        files[name] ?? new Uint8Array(),
      )
      expect(Buffer.from(digest).toString('hex'), name).toBe(hash)
    }
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-pass-'))
    await writeFile(
      path.join(dir, 'manifest.json'),
      files['manifest.json'] ?? '',
    )
    await writeFile(path.join(dir, 'signature'), files.signature ?? '')
    await writeFile(path.join(dir, 'ca.pem'), certPem)
    execFileSync(
      'openssl',
      [
        'cms',
        '-verify',
        '-binary',
        '-inform',
        'DER',
        '-in',
        path.join(dir, 'signature'),
        '-content',
        path.join(dir, 'manifest.json'),
        '-CAfile',
        path.join(dir, 'ca.pem'),
        '-purpose',
        'any',
        '-out',
        '/dev/null',
      ],
      { stdio: 'pipe' },
    )
  })

  test("credits the pass can't see never become a to-do on it", () => {
    const { pass } = passContents(
      catalog,
      {
        memberships: [],
        cards: [{ id: 'amex-platinum' }, { id: 'amex-gold' }],
      },
      '2026-11-03',
      IDENTITY,
      'serial-2',
    )
    expect(JSON.stringify(pass)).not.toMatch(/see pass details|[Ee]nroll/)
  })

  test("an activation that hasn't opened yet says the day it opens", () => {
    const front = (date: string) => {
      const { pass } = passContents(
        catalog,
        {
          memberships: [],
          cards: [
            {
              id: 'chase-freedom-flex',
              activated: [
                'q4-2026-grocery',
                'q4-2026-dining',
                'q4-2026-american-red-cross',
              ],
            },
          ],
        },
        date,
        IDENTITY,
        'serial-3',
      )
      const card = pass.storeCard as {
        secondaryFields: { value: string }[]
      }
      return card.secondaryFields[0]?.value
    }
    expect(front('2026-12-01')).toBe(
      "Activate Freedom Flex's Q1 2027 bonus on or after Dec 15",
    )
    expect(front('2026-12-15')).not.toMatch(/on or after/)
  })

  test("an open activation with no issuer deadline isn't given one", () => {
    const noDeadline: Catalog = {
      ...catalog,
      cards: catalog.cards.map((card) =>
        card.id === 'chase-freedom-flex'
          ? {
              ...card,
              rules: card.rules.map((rule) => {
                if (rule.valid_from !== '2027-01-01') return rule
                const { activate_by: _, ...rest } = rule
                return rest
              }),
            }
          : card,
      ),
    }
    const front = (date: string) => {
      const { pass } = passContents(
        noDeadline,
        {
          memberships: [],
          cards: [
            {
              id: 'chase-freedom-flex',
              activated: [
                'q4-2026-grocery',
                'q4-2026-dining',
                'q4-2026-american-red-cross',
              ],
            },
          ],
        },
        date,
        IDENTITY,
        'serial-3',
      )
      const card = pass.storeCard as {
        secondaryFields: { value: string }[]
      }
      return card.secondaryFields[0]?.value
    }
    expect(front('2026-12-16')).toBe("Activate Freedom Flex's Q1 2027 bonus")
    expect(front('2026-12-31')).toBe("Activate Freedom Flex's Q1 2027 bonus")
  })

  test('an activation with an issuer deadline says it', () => {
    const { pass } = passContents(
      catalog,
      { memberships: [], cards: [{ id: 'chase-freedom-flex' }] },
      '2026-11-03',
      IDENTITY,
      'serial-3',
    )
    const card = pass.storeCard as { secondaryFields: { value: string }[] }
    expect(card.secondaryFields[0]?.value).toBe(
      'Activate Freedom Flex by Dec 14',
    )
  })

  test('the pass says who asked for it', () => {
    const back = (maker?: 'app' | 'site') => {
      const { pass } = passContents(
        catalog,
        WALLET,
        '2026-11-03',
        IDENTITY,
        'serial-4',
        maker,
      )
      const card = pass.storeCard as {
        backFields: { key: string; value: string }[]
      }
      return (key: string) =>
        card.backFields.find((f) => f.key === key)?.value ?? ''
    }
    const site = back()
    expect(site('privacy')).toContain('your browser sent')
    expect(site('refresh')).toContain('https://earnrate.dev/#wallet')
    const app = back('app')
    expect(app('privacy')).toContain('the app sent')
    expect(app('refresh')).toContain('Open earnrate')
    expect(app('refresh')).not.toContain('earnrate.dev')
  })

  test('a row whose pick needs its travel site says so on a line of its own', () => {
    const wallet: PassWallet = {
      memberships: [],
      cards: [{ id: 'capital-one-venture-x' }, { id: 'citi-double-cash' }],
    }
    const { pass } = passContents(
      catalog,
      wallet,
      '2026-11-03',
      IDENTITY,
      'serial-5',
    )
    const sheet = cheatSheet(
      catalog,
      WalletSchema.parse({ cards: wallet.cards }),
      '2026-11-03',
    )
    const hotels = sheet.rows.find((r) => r.label === 'Hotels')
    expect(hotels?.via).toBe('Capital One Travel')
    const card = pass.storeCard as {
      backFields: { key: string; value: string }[]
    }
    const lines = card.backFields
      .find((f) => f.key === 'all-hotels')
      ?.value.split('\n')
    expect(lines?.[1]).toBe(
      'Only for hotels booked through Capital One Travel.',
    )
    const groceries = card.backFields.find((f) => f.key === 'all-groceries')
    expect(groceries?.value).not.toContain('through')
  })

  test('the Abroad row says what a foreign fee costs in words, as the other rows say their rate, with no minus', () => {
    const { pass } = passContents(
      catalog,
      {
        memberships: [],
        cards: [{ id: 'citi-double-cash' }, { id: 'chase-freedom-unlimited' }],
      },
      '2026-11-03',
      IDENTITY,
      'serial-7',
    )
    const card = pass.storeCard as {
      backFields: { key: string; value: string }[]
    }
    const abroad = card.backFields.find((f) => f.key === 'all-abroad')?.value
    expect(abroad?.split('\n')[0]).toMatch(/^[A-Za-z ]+ · costs \d+(\.\d+)?%$/)
    expect(JSON.stringify(pass)).not.toMatch(/−\d/)
  })

  test("the back sets a card's name apart from its rate, so a name that ends in a rate reads once", () => {
    const { pass } = passContents(
      catalog,
      { memberships: [], cards: [{ id: 'sofi-unlimited-2' }] },
      '2026-11-03',
      IDENTITY,
      'serial-8',
    )
    const card = pass.storeCard as {
      backFields: { key: string; value: string }[]
    }
    const everything = card.backFields.find(
      (f) => f.key === 'all-everything-else',
    )
    expect(everything?.value.split('\n')[0]).toBe('SoFi Unlimited 2% · 2%')
  })

  test('the pass says what it was made from', () => {
    const { pass } = passContents(
      catalog,
      WALLET,
      '2026-11-03',
      IDENTITY,
      'serial-6',
    )
    const card = pass.storeCard as {
      backFields: { key: string; value: string }[]
    }
    const privacy = card.backFields.find((f) => f.key === 'privacy')?.value
    for (const sent of [
      'cards',
      'picks',
      'activations',
      'checkout names',
      'memberships',
      "today's date",
      'no amounts',
    ])
      expect(privacy).toContain(sent)
  })

  test('a checkout label shows only when it reads as a card name', () => {
    for (const label of ['Amex Gold', 'BCP 1007', 'Costco card'])
      expect(plainLabel(label), label).toBe(true)
    for (const label of [
      'Call 18005550100',
      'www.example.com',
      'example.co/x',
      'help@example.com',
      'https://x',
      'A label far too long for the strip',
    ])
      expect(plainLabel(label), label).toBe(false)
  })

  test("Anthropic's addresses are limited like any other", async () => {
    const keys: string[] = []
    const limited: PassEnv = {
      ...env,
      LIMITER: {
        limit: ({ key }: { key: string }) => {
          keys.push(key)
          return Promise.resolve({ success: false })
        },
      },
    }
    const res = await worker().fetch(
      new Request('https://pass.earnrate.dev/', {
        method: 'POST',
        headers: { 'cf-connecting-ip': '160.79.105.20' },
        body: 'wallet=%7B%7D',
      }),
      limited,
    )
    expect(res.status).toBe(429)
    expect(keys).toEqual(['160.79.105.20'])
  })

  test("the iPhone app's request makes a pass and isn't counted", async () => {
    useCatalog(catalog)
    const wallet = WalletSchema.parse({
      version: 1,
      valuations: {},
      memberships: ['amazon-prime'],
      cards: [
        { id: 'amex-gold', checkout_label: 'Gold' },
        { id: 'chase-freedom-flex' },
        { id: 'citi-double-cash' },
      ],
    })
    const pass = walletPass({ wallet, today: '2026-11-03' })
    if (!pass) throw new Error('no pass request')
    // As PassRequest.swift encodes it: every byte but A-Z a-z 0-9 - . _ ~
    // percent-encoded, fields joined with &.
    const encode = (v: string) =>
      [...new TextEncoder().encode(v)]
        .map((b) => {
          const c = String.fromCharCode(b)
          return /[A-Za-z0-9\-._~]/.test(c)
            ? c
            : `%${b.toString(16).toUpperCase().padStart(2, '0')}`
        })
        .join('')
    const body = pass.fields
      .map((f) => `${encode(f.name)}=${encode(f.value)}`)
      .join('&')
    const points: { blobs?: string[] }[] = []
    const res = await worker().fetch(
      new Request(pass.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/vnd.apple.pkpass',
          'accept-language': 'en',
          'user-agent': 'earnrate (iPhone)',
        },
        body,
      }),
      { ...env, USAGE: { writeDataPoint: (p) => points.push(p) } },
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/vnd.apple.pkpass')
    expect(points).toEqual([])
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()))
    const made = JSON.parse(new TextDecoder().decode(files['pass.json'])) as {
      storeCard: { backFields: { key: string; value: string }[] }
    }
    const privacy = made.storeCard.backFields.find((f) => f.key === 'privacy')
    expect(privacy?.value).toContain('the app sent')
  })

  test('the Worker refuses what it can’t make a pass from', async () => {
    const w = worker()
    expect((await post(w, { wallet: 'not json' })).status).toBe(400)
    expect(
      (
        await post(w, {
          wallet: JSON.stringify({ cards: [{ id: 'made-up-card' }] }),
        })
      ).status,
    ).toBe(400)
    expect(
      (await post(w, { wallet: JSON.stringify({ cards: [] }) })).status,
    ).toBe(400)
    expect(
      (
        await post(w, {
          wallet: JSON.stringify({
            cards: [{ id: 'amex-gold', cap_usage: {} }],
          }),
        })
      ).status,
    ).toBe(400)
    expect((await post(w, { wallet: 'x'.repeat(20_000) })).status).toBe(413)
    expect((await post(w, { wallet: JSON.stringify(WALLET) }, {})).status).toBe(
      503,
    )
    const get = await w.fetch(new Request('https://pass.earnrate.dev/'), env)
    expect(get.status).toBe(302)
    expect(get.headers.get('location')).toBe('https://earnrate.dev/#wallet')
    expect(
      (await w.fetch(new Request('https://pass.earnrate.dev/x'), env)).status,
    ).toBe(404)
  })

  test('passes are counted by outcome and kind of device, nothing else', async () => {
    const points: { blobs?: string[] }[] = []
    const e: PassEnv = {
      ...env,
      USAGE: { writeDataPoint: (p) => points.push(p) },
    }
    const w = worker()
    const send = (wallet: string) =>
      w.fetch(
        new Request('https://pass.earnrate.dev/', {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'user-agent':
              'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) Safari',
          },
          body: new URLSearchParams({ wallet }).toString(),
        }),
        e,
      )
    expect((await send(JSON.stringify(WALLET))).status).toBe(200)
    expect((await send('not json')).status).toBe(400)
    expect(points.map((p) => p.blobs)).toEqual([
      ['pass-made', 'iphone'],
      ['pass-refused:400', 'iphone'],
    ])
  })

  test('the pass Worker has no storage and no logs, only counts', async () => {
    const config = await readFile(
      path.join(ROOT, 'pass/wrangler.jsonc'),
      'utf8',
    )
    expect(config).toContain('"observability": { "enabled": false }')
    expect(config).not.toMatch(
      /kv_namespaces|durable_objects|d1_databases|r2_buckets/,
    )
  })
})
