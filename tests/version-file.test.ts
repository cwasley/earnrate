import { expect, test } from 'vitest'
import {
  parseCatalogVersion,
  versionFile,
  type OfferChecks,
} from '../src/data/catalog-file.ts'
import { loadCatalog } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { checkedEvidence, quotesHash } from '../src/schema/checks.ts'

const catalog = await loadCatalog()
const CHECKED = ['alliant-cashback-visa-signature', 'amex-blue-business-cash']
const checked: Catalog = {
  ...catalog,
  checks: {
    version: 1,
    cards: Object.fromEntries(
      catalog.cards
        .filter((c) => CHECKED.includes(c.id))
        .map((c) => [
          c.id,
          {
            full: {
              passed: '2099-01-01',
              hash: quotesHash(
                { evidence: checkedEvidence(catalog, c) },
                'full',
              ),
              by: 'automatic' as const,
            },
            offers: {
              passed: '2099-01-02',
              hash: quotesHash(c, 'offers'),
              by: 'automatic' as const,
            },
          },
        ]),
    ),
  },
}
const version = { format: 1, version: '2026.12.05.6' }

test('the version file holds a card id and a day for each check, and offer days only under `offers`', () => {
  const file = versionFile(version, checked)
  expect(parseCatalogVersion(JSON.parse(JSON.stringify(file)))).toEqual(file)
  const { offers, ...days } = file.checks ?? {}
  expect(days).toEqual(
    Object.fromEntries(CHECKED.map((id) => [id, '2099-01-01'])),
  )
  expect((offers as OfferChecks).version).toBe(version.version)
  // Alliant's card has no welcome offer to date.
  expect((offers as OfferChecks).days).toEqual({
    'amex-blue-business-cash': '2099-01-02',
  })
})

test('with no checks, announcements or switches it is the format and version alone', () => {
  const { checks: _checks, ...unchecked } = catalog
  expect(versionFile(version, unchecked)).toEqual(version)
})

test('an announcement or a switch sits beside the checks and leaves them as they were', () => {
  const news = [
    {
      id: '2026-12-20-new-card',
      title: 'A new card worth a look',
      body: 'The best card for groceries changed this week.',
      starts: '2026-12-20',
      ends: '2027-01-05',
      card: CHECKED[0] ?? '',
    },
  ]
  const file = versionFile(version, checked, news, ['watchHere'])
  expect(file).toEqual({
    ...versionFile(version, checked),
    news,
    off: ['watchHere'],
  })
})
