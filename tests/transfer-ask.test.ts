import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { VALUATION_PROFILES } from '../src/engine/profiles.ts'
import { transferAsk } from '../site/app/transfer-ask.ts'

const catalog = await loadCatalog()

describe("My wallet's points tick", () => {
  test('names the programs it changes, in the order the cards hold them', () => {
    expect(transferAsk(catalog, ['UR', 'MR'])).toBe(
      'I transfer Chase and Amex points to airlines and hotels',
    )
  })

  test('names one program alone', () => {
    expect(transferAsk(catalog, ['MR'])).toBe(
      'I transfer Amex points to airlines and hotels',
    )
  })

  test('every program the tick changes has a name', () => {
    for (const id of Object.keys(VALUATION_PROFILES['points-heavy']))
      expect(transferAsk(catalog, [id]), id).not.toContain(id)
  })
})
