import path from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { build } from 'esbuild'
import { beforeAll, describe, expect, test } from 'vitest'
import { catalogFile, loadCatalog } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import {
  checkedEvidence,
  quotesHash,
  type SourceStatus,
} from '../src/schema/checks.ts'
import { versionFile } from '../src/data/catalog-file.ts'
import {
  offerChecked,
  offerCheckedOn,
  offerSeenText,
} from '../src/engine/checked.ts'
import { inEffect } from '../src/engine/periods.ts'
import { capitalize } from '../src/engine/text.ts'
import { ROOT } from './helpers.ts'

// Each engine is the built script in a context of its own, as each Engine
// in the app is: nothing loaded until it's told.
type Engine = {
  load: (json: string, bundle?: string) => number
  checkCatalog: (json: string, bundle?: string) => string
  catalogInfo: () => string
  addCard: (request: string) => string
  protection: (request: string) => string
  cardPage: (request: string) => string
  compareCards: (request: string) => string
  answer: (request: string) => string
  useChecks: (json: string) => number
}

type Stored = { version: string; catalog: Catalog }
type File = Awaited<ReturnType<typeof catalogFile>>

const BUNDLED = '2026.01.01'
const today = '2026-12-05'

let script = ''
let catalog: Catalog
let bundle = ''
let file: File
let whole: Covered

beforeAll(async () => {
  const built = await build({
    entryPoints: [path.join(ROOT, 'ios/engine/entry.ts')],
    bundle: true,
    format: 'iife',
    platform: 'neutral',
    target: 'es2022',
    write: false,
    logLevel: 'silent',
  })
  script = built.outputFiles[0]?.text ?? ''
  catalog = await loadCatalog()
  bundle = JSON.stringify({ version: BUNDLED, catalog })
  file = await catalogFile()
  const own = fresh()
  own.load(bundle)
  whole = covered(own)
})

function fresh(): Engine {
  const context = createContext({})
  runInContext(script, context)
  return runInContext('earnrate', context) as Engine
}

const ask = (f: (request: string) => string, request: object): unknown =>
  JSON.parse(f(JSON.stringify(request)))

function walletOf(engine: Engine, ids: string[]): unknown {
  let wallet: unknown = null
  for (const id of ids)
    wallet = (
      ask(engine.addCard, {
        wallet,
        id,
        today,
      }) as { wallet: unknown }
    ).wallet
  return wallet
}

type Screen = { yours: { card: { id: string } }[]; none: string | null }
type Covered = { phone: string[]; rental: string[]; tax: string[] }

// The cards of a wallet a protection screen names: its phone protection
// and rental coverage come only from data/protections.yaml. And a tax
// payment's fee line, which comes only from data/tax-payments.yaml.
function covered(engine: Engine): Covered {
  const wallet = walletOf(engine, [
    'chase-sapphire-preferred',
    'wells-fargo-active-cash',
  ])
  const yours = (id: string) =>
    (ask(engine.protection, { id, wallet, today }) as Screen).yours.map(
      (y) => y.card.id,
    )
  return {
    phone: yours('phone'),
    rental: yours('rental'),
    tax: taxLines(engine),
  }
}

const TAX_LINE =
  'After the lowest IRS card fee, 1.75% ($87.50), Citi Double Cash comes out ahead.'

function taxLines(engine: Engine): string[] {
  const wallet = walletOf(engine, [
    'chase-sapphire-preferred',
    'citi-double-cash',
  ])
  const screen = ask(engine.answer, {
    query: 'taxes 5000',
    wallet,
    today,
  }) as { callouts: string[] }
  return screen.callouts.filter((c) => c.includes('IRS card fee'))
}

const without = ({
  perks,
  protections,
  travelSites,
  taxPayments,
  billPrices,
  ...rest
}: Catalog) => rest

describe('downloaded card data keeps what only the app has', () => {
  test('the facts are in the data to begin with', () => {
    expect(catalog.perks).toBeDefined()
    expect(catalog.protections).toBeDefined()
    expect(catalog.travelSites).toBeDefined()
    expect(catalog.taxPayments).toBeDefined()
    expect(whole.phone).toContain('wells-fargo-active-cash')
    expect(whole.rental).toContain('chase-sapphire-preferred')
    expect(whole.tax).toEqual([TAX_LINE])
  })

  test('a release checked by an engine with nothing loaded keeps all four', () => {
    const checker = fresh()
    const stored = JSON.parse(
      checker.checkCatalog(JSON.stringify(file), bundle),
    ) as Stored
    expect(stored.version).toBe(file.version)
    expect(stored.catalog).toEqual(catalog)
    expect(covered(checker)).toEqual(whole)

    const relaunched = fresh()
    relaunched.load(JSON.stringify(stored), bundle)
    expect(JSON.parse(relaunched.catalogInfo())).toMatchObject({
      version: file.version,
    })
    expect(covered(relaunched)).toEqual(covered(checker))
  })

  test('a stored copy saved without them gets them back at the next launch', () => {
    const stripped = JSON.stringify({
      version: file.version,
      catalog: without(catalog),
    })
    const broken = fresh()
    broken.load(stripped)
    expect(covered(broken)).toEqual({ phone: [], rental: [], tax: [] })

    const repaired = fresh()
    repaired.load(stripped, bundle)
    expect(covered(repaired)).toEqual(whole)
  })

  test('a stored copy build 48 saved gets the tax fees at the next launch and keeps them after a download', () => {
    const { taxPayments, ...saved } = catalog
    expect(taxPayments).toBeDefined()
    const stored = JSON.stringify({ version: file.version, catalog: saved })
    const relaunched = fresh()
    relaunched.load(stored, bundle)
    expect(covered(relaunched)).toEqual(whole)

    const release = {
      ...file,
      version: `${file.version.split('.').slice(0, 3).join('.')}.99`,
    }
    const updated = fresh()
    updated.load(stored, bundle)
    const next = JSON.parse(
      updated.checkCatalog(JSON.stringify(release), bundle),
    ) as Stored
    expect(next.catalog.taxPayments).toEqual(catalog.taxPayments)
    expect(covered(updated)).toEqual(whole)

    const later = fresh()
    later.load(JSON.stringify(next))
    expect(taxLines(later)).toEqual([TAX_LINE])
  })

  test("an app update's facts replace the ones a stored copy was saved with", () => {
    const older: Catalog = {
      ...catalog,
      protections: { cell_phone: [], car_rental: [] },
    }
    const engine = fresh()
    engine.load(
      JSON.stringify({ version: file.version, catalog: older }),
      bundle,
    )
    expect(covered(engine)).toEqual(whole)
  })

  test('a card a later release adds has none of them, and says so plainly', () => {
    const added = 'citi-double-cash-two'
    const cards = file.data.cards as { id: string; name: string }[]
    const model = cards.find((c) => c.id === 'citi-double-cash')
    const release = {
      ...file,
      data: {
        ...file.data,
        cards: [
          ...cards,
          { ...model, id: added, name: 'Citi Double Cash Two' },
        ],
      },
    }
    const engine = fresh()
    engine.checkCatalog(JSON.stringify(release), bundle)
    expect(covered(engine)).toEqual(whole)
    const wallet = walletOf(engine, [added])
    for (const id of ['phone', 'rental']) {
      const screen = ask(engine.protection, { id, wallet, today }) as Screen
      expect(screen.yours).toEqual([])
      expect(screen.none).not.toBeNull()
    }
    expect(
      (ask(engine.cardPage, { id: added, wallet, today }) as { name: string })
        .name,
    ).toBe('Citi Double Cash Two')
  })

  test('facts about a card a later release drops are left unused', () => {
    const dropped = 'wells-fargo-active-cash'
    expect(whole.phone).toContain(dropped)
    const release = {
      ...file,
      data: {
        ...file.data,
        cards: (file.data.cards as { id: string }[]).filter(
          (c) => c.id !== dropped,
        ),
        changes: (file.data.changes as { card?: string }[]).filter(
          (c) => c.card !== dropped,
        ),
      },
    }
    const engine = fresh()
    engine.checkCatalog(JSON.stringify(release), bundle)
    const wallet = walletOf(engine, ['chase-sapphire-preferred'])
    for (const id of ['phone', 'rental']) {
      const screen = ask(engine.protection, { id, wallet, today }) as Screen & {
        every: { card: { id: string } }[]
      }
      expect(screen.every.map((e) => e.card.id)).not.toContain(dropped)
    }
    expect(
      ask(engine.answer, {
        query: 'Hertz',
        wallet,
        today,
      }) as { answer: unknown },
    ).toBeDefined()
  })
})

describe("a card's checked day", () => {
  type Page = { checked: string }
  type Compare = {
    small: { rows: { id: string; a: string; b: string }[] }
    offers: { cards: { asOf: string | null }[] }
  }
  const platinum = () => {
    const card = catalog.cards.find((c) => c.id === 'amex-platinum')
    if (!card) throw new Error('no amex-platinum')
    return card
  }
  const checked = (engine: Engine, id = 'amex-platinum') =>
    (ask(engine.cardPage, { id, today }) as Page).checked
  const review = () => {
    const [y, m, d] = platinum().last_verified.split('-').map(Number)
    return new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d)).toLocaleDateString(
      'en-US',
      { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' },
    )
  }
  const loadedWith = (checks: string) => {
    const engine = fresh()
    engine.load(bundle)
    engine.useChecks(checks)
    return engine
  }

  test("with no checks it's the last full review, as before", () => {
    const engine = fresh()
    engine.load(bundle)
    expect(platinum().last_verified <= '2026-12-01').toBe(true)
    expect(checked(engine)).toBe(
      `Checked against the bank's terms ${review()}.`,
    )
  })

  test("a later check of the issuer's pages names the issuer and its day", () => {
    const engine = loadedWith(JSON.stringify({ 'amex-platinum': '2026-12-01' }))
    expect(checked(engine)).toBe(
      "Checked on American Express' pages Dec 1, 2026.",
    )
    expect(checked(engine, 'chase-sapphire-preferred')).toMatch(
      /^Checked against the bank's terms /,
    )
    const screen = ask(engine.compareCards, {
      a: 'amex-platinum',
      b: 'chase-sapphire-preferred',
      today,
    }) as Compare
    expect(screen.small.rows.find((r) => r.id === 'checked')).toMatchObject({
      a: 'Dec 1, 2026',
      b: review(),
    })
  })

  test.each([
    '{}',
    JSON.stringify({ 'chase-sapphire-preferred': '2026-12-01' }),
    JSON.stringify({ 'amex-platinum': '2026-12-6' }),
    JSON.stringify({ 'amex-platinum': '2026-02-30' }),
    JSON.stringify({ 'amex-platinum': 'Dec 1, 2026' }),
    JSON.stringify({ 'amex-platinum': 20261201 }),
    JSON.stringify({ 'amex-platinum': null }),
    JSON.stringify({ 'amex-platinum': '2026-12-06' }),
    JSON.stringify({ 'amex-platinum': '2026-10-31' }),
    JSON.stringify(['amex-platinum', '2026-12-01']),
    'null',
    '"2026-12-01"',
    'not json',
  ])(
    'a check that is missing, malformed, in the future or before the review is left out: %s',
    (checks) => {
      expect(checked(loadedWith(checks))).toBe(
        `Checked against the bank's terms ${review()}.`,
      )
    },
  )

  test("the version file earnrate.dev builds from the source check's status shows on the card page", () => {
    const card = platinum()
    const status: SourceStatus = {
      version: 1,
      cards: {
        [card.id]: {
          full: {
            passed: '2026-12-02',
            hash: quotesHash(
              { evidence: checkedEvidence(catalog, card) },
              'full',
            ),
            by: 'automatic',
          },
        },
        'chase-sapphire-preferred': {
          full: { passed: '2026-12-02', hash: '0123456789abcdef', by: 'hand' },
        },
      },
    }
    const built = versionFile(
      { format: file.format, version: file.version },
      { ...catalog, checks: status },
    )
    expect(built.checks).toEqual({
      [card.id]: '2026-12-02',
      offers: { version: file.version, days: {} },
    })
    const engine = loadedWith(JSON.stringify(built.checks))
    expect(checked(engine)).toBe(
      "Checked on American Express' pages Dec 2, 2026.",
    )
    expect(checked(engine, 'chase-sapphire-preferred')).toMatch(
      /^Checked against the bank's terms /,
    )
    expect(
      versionFile({ format: file.format, version: file.version }, catalog),
    ).toEqual({ format: file.format, version: file.version })
  })

  test("offers are dated by the version file's offer checks, as the site dates them", () => {
    const offerReview = (id: string) =>
      offerCheckedOn(catalog.cards.find((c) => c.id === id) ?? platinum())
    const pass = (
      passed: string,
      evidence: Catalog['cards'][number]['evidence'],
      mode: 'full' | 'offers',
    ) => ({
      passed,
      hash: quotesHash({ evidence }, mode),
      by: 'automatic' as const,
    })
    const status: SourceStatus = {
      version: 1,
      cards: Object.fromEntries(
        catalog.cards.map((c) => [
          c.id,
          {
            full: pass('2026-12-08', checkedEvidence(catalog, c), 'full'),
            offers: pass('2026-12-10', c.evidence, 'offers'),
          },
        ]),
      ),
    }
    const site = { ...catalog, checks: status }
    const built = versionFile({ format: file.format, version: BUNDLED }, site)
    expect(built.checks?.offers).toMatchObject({
      version: BUNDLED,
      days: { 'amex-platinum': '2026-12-10' },
    })
    const engine = loadedWith(JSON.stringify(built.checks))
    const issuer = (c: Catalog['cards'][number]) =>
      catalog.issuers.find((i) => i.id === c.issuer)
    // A card with an offer from each issuer: a card page takes a while.
    const byIssuer = new Map(
      catalog.cards
        .filter((c) => c.welcome_offer && inEffect(c.welcome_offer, today))
        .map((c) => [c.issuer, c]),
    )
    for (const card of byIssuer.values()) {
      const page = ask(engine.cardPage, { id: card.id, today }) as {
        offer: { asOf: string } | null
      }
      expect(page.offer?.asOf, card.id).toBe(
        `${capitalize(offerSeenText(offerChecked(card, site), card, issuer(card)))}.`,
      )
    }
    expect(
      (
        ask(engine.cardPage, { id: 'amex-platinum', today }) as {
          offer: { asOf: string }
        }
      ).offer.asOf,
    ).toBe("Offer seen on American Express' page Dec 10, 2026.")
    const compare = ask(engine.compareCards, {
      a: 'amex-platinum',
      b: 'chase-sapphire-preferred',
      today,
    }) as Compare
    expect(compare.offers.cards[0]?.asOf).toBe(
      "Offer seen on American Express' page Dec 10, 2026.",
    )
    const next = ask(
      (engine as unknown as { nextCard: (r: string) => string }).nextCard,
      { all: true, today },
    ) as { rows: { card: { id: string }; offer: string; asOf: string }[] }
    const row = next.rows.find((r) => offerReview(r.card.id) < '2026-12-10')
    expect(row?.offer).toContain(
      "Public offer seen on the bank's page Dec 10, 2026.",
    )
    expect(row?.asOf).toMatch(/^Offer seen Dec 10, 2026/)
  })

  test('offer days are used only on the card data they were sent for, or newer', () => {
    const status: SourceStatus = {
      version: 1,
      cards: {
        'amex-platinum': {
          offers: {
            passed: '2026-12-10',
            hash: quotesHash(platinum(), 'offers'),
            by: 'automatic',
          },
        },
      },
    }
    const sentFor = (version: string) =>
      JSON.stringify(
        versionFile(
          { format: file.format, version },
          { ...catalog, checks: status },
        ).checks,
      )
    const asOf = (engine: Engine) =>
      (
        ask(engine.cardPage, { id: 'amex-platinum', today }) as {
          offer: { asOf: string }
        }
      ).offer.asOf
    const seen = "Offer seen on American Express' page Dec 10, 2026."
    const review = /^Per the bank's page as of /
    expect(file.version > BUNDLED).toBe(true)

    expect(asOf(loadedWith(sentFor(BUNDLED)))).toBe(seen)
    expect(asOf(loadedWith(sentFor('2025.12.01')))).toBe(seen)
    const fullOnly = versionFile(
      { format: file.format, version: BUNDLED },
      {
        ...catalog,
        checks: {
          version: 1,
          cards: {
            'amex-platinum': {
              full: {
                passed: '2026-12-10',
                hash: quotesHash(
                  { evidence: checkedEvidence(catalog, platinum()) },
                  'full',
                ),
                by: 'automatic',
              },
            },
          },
        },
      },
    ).checks
    expect(fullOnly?.offers).toEqual({ version: BUNDLED, days: {} })
    expect(asOf(loadedWith(JSON.stringify(fullOnly)))).toBe(seen)

    const older = loadedWith(sentFor(file.version))
    expect(asOf(older)).toMatch(review)
    older.checkCatalog(JSON.stringify(file), bundle)
    expect(asOf(older)).toBe(seen)

    const refused = loadedWith(sentFor(file.version))
    expect(() =>
      refused.checkCatalog(
        JSON.stringify({ ...file, data: { ...file.data, cards: 'none' } }),
        bundle,
      ),
    ).toThrow()
    expect(asOf(refused)).toMatch(review)

    expect(
      asOf(loadedWith(JSON.stringify({ 'amex-platinum': '2026-12-10' }))),
    ).toMatch(review)
  })

  test('without offer days (an older version file, or none yet) offers keep their review day', () => {
    const engine = loadedWith(
      JSON.stringify({ 'chase-sapphire-preferred': '2026-12-01' }),
    )
    const page = ask(engine.cardPage, { id: 'amex-platinum', today }) as {
      offer: { asOf: string } | null
    }
    expect(page.offer?.asOf).toMatch(/^Per the bank's page as of /)
    const none = fresh()
    none.load(bundle)
    expect(
      (
        ask(none.cardPage, { id: 'amex-platinum', today }) as {
          offer: { asOf: string }
        }
      ).offer.asOf,
    ).toMatch(/^Per the bank's page as of /)
  })

  test('a compared card with no offer is undated', () => {
    const engine = loadedWith(JSON.stringify({}))
    const none = catalog.cards.find((c) => c.welcome_offer === undefined)
    if (!none) throw new Error('every card has an offer')
    const screen = ask(engine.compareCards, {
      a: none.id,
      b: 'amex-platinum',
      today,
    }) as {
      offers: {
        cards: { card: { id: string }; terms: string; asOf: string | null }[]
      }
    }
    const row = screen.offers.cards.find((c) => c.card.id === none.id)
    expect(row?.terms).toBe("No public welcome offer on its bank's page.")
    expect(row?.asOf).toBeNull()
  })

  test("the offer keeps its later review, and checks don't follow a newer release", () => {
    const engine = loadedWith(JSON.stringify({ 'amex-platinum': '2026-12-01' }))
    const offers = (
      ask(engine.compareCards, {
        a: 'amex-platinum',
        b: 'chase-sapphire-preferred',
        today,
      }) as Compare
    ).offers.cards
    expect(offers[0]?.asOf).toMatch(/^Per the bank's page as of /)
    expect(offers[0]?.asOf).not.toContain('Dec 1, 2026')
    const reviewed = {
      ...file,
      data: {
        ...file.data,
        cards: (file.data.cards as { id: string }[]).map((c) =>
          c.id === 'amex-platinum' ? { ...c, last_verified: '2026-12-03' } : c,
        ),
      },
    }
    engine.checkCatalog(JSON.stringify(reviewed), bundle)
    expect(checked(engine)).toBe(
      "Checked against the bank's terms Dec 3, 2026.",
    )
  })
})
