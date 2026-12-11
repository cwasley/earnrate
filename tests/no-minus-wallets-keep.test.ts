import { beforeAll, describe, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { feeCards, keepAndFeeWorth } from './no-minus-wallets-helpers.ts'

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
})

describe('no wallet answer shows a negative figure', () => {
  // One test per card: each card's fee worth and report take a few hundred
  // milliseconds, too slow to sweep in one test on a CI runner.
  test.for(feeCards)('keep or replace and fee worth, for %s', (id) => {
    keepAndFeeWorth(catalog, id)
  })
})
