import { beforeAll, describe, expect, test } from 'vitest'
import type { Catalog } from '../src/schema/catalog.ts'
import {
  checkedEvidence,
  quotesHash,
  type SourceStatus,
} from '../src/schema/checks.ts'
import { versionFile } from '../src/data/catalog-file.ts'
import {
  ask,
  buildEngine,
  bundle,
  catalog,
  checked,
  covered,
  file,
  fresh,
  loadedWith,
  platinum,
  review,
  TAX_LINE,
  taxLines,
  today,
  walletOf,
  without,
  type Compare,
  type Covered,
  type Screen,
  type Stored,
} from './ios-card-data-helpers.ts'

let whole: Covered

beforeAll(async () => {
  await buildEngine()
  const own = fresh()
  own.load(bundle)
  whole = covered(own)
})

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

  test('a download needs the bundled restriction for each cruise currency', () => {
    const royal = 'bank-of-america-royal-one'
    const carnival = 'barclays-carnival-rewards-mastercard'
    const plus = 'bank-of-america-royal-one-plus'
    const cruiseCards = (missing: string[]) => {
      const older = structuredClone(catalog)
      if (older.perks)
        older.perks.brand_only = older.perks.brand_only?.filter(
          (b) => !missing.includes(b.currency),
        )
      const stored = JSON.parse(
        fresh().checkCatalog(
          JSON.stringify(file),
          JSON.stringify({ catalog: older }),
        ),
      ) as Stored
      const ids = stored.catalog.cards.map((c) => c.id)
      return [royal, plus, carnival].filter((id) => ids.includes(id))
    }
    expect(cruiseCards(['royal-one-points'])).toEqual([carnival])
    expect(cruiseCards(['carnival-rewards-points'])).toEqual([royal, plus])
    expect(cruiseCards([])).toEqual([royal, plus, carnival])

    const current = fresh()
    current.checkCatalog(JSON.stringify(file), bundle)
    const cash = 'bank-of-america-unlimited-cash-rewards'
    const wallet = walletOf(current, [plus, cash])
    const pick = (query: string) =>
      ask(current.answer, { query, amount: 100, wallet, today })
    expect(pick('Hilton')).toMatchObject({ pick: { cardId: cash } })
    expect(pick('Celebrity Beyond onboard spa')).toMatchObject({
      pick: { cardId: plus },
    })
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
