import { beforeAll, describe, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import {
  feeCardsHalf,
  REPORT_TEST,
  reportAndRate,
} from './no-minus-wallets-helpers.ts'

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
})

describe('no wallet answer shows a negative figure', () => {
  test.for(feeCardsHalf(1))(REPORT_TEST, (id) => {
    reportAndRate(catalog, id)
  })
})
