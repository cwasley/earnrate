import { expect, test } from 'vitest'
import {
  losingRows,
  rowText,
  sampleOffers,
} from '../scripts/offer-worth-sample.ts'
import { loadCatalog } from '../src/data/load.ts'

const TIMEOUT = 240_000
const WALLETS = 40

test(
  'no card listed for 40 made-up wallets loses money on typical purchases, and no first pick does on any',
  async () => {
    const { rows } = sampleOffers(
      await loadCatalog(),
      '2026-12-22',
      1,
      WALLETS,
      2,
    )
    expect(rows.length).toBeGreaterThan(1000)
    expect(losingRows(rows).map(rowText)).toEqual([])
  },
  TIMEOUT,
)
