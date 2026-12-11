import { beforeAll, describe, expect, test } from 'vitest'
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
import {
  ask,
  buildEngine,
  BUNDLED,
  bundle,
  catalog,
  file,
  fresh,
  loadedWith,
  platinum,
  today,
  type Compare,
  type Engine,
} from './ios-card-data-helpers.ts'

beforeAll(buildEngine)

describe("a card's checked day", () => {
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
})
