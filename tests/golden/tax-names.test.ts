import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { isFederalTax } from '../../src/engine/federal-tax.ts'
import { recommend } from '../../src/engine/recommend.ts'
import {
  resolveSpendLines,
  simulateWallet,
  spendLineFor,
} from '../../src/engine/simulate.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase } from './fixtures.ts'

const goldenTest = test
const catalog = await loadCatalog()
const DATE = '2026-12-27'
const DOUBLE = 'citi-double-cash'
const place = (typed: string) => resolvePlace(catalog, typed, null)
const walletOf = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })
const answer = (typed: string, ids: string[], country = 'US') =>
  recommend(
    catalog,
    walletOf(...ids),
    { ...purchase(typed, { date: DATE }), country },
    place(typed),
    { today: DATE },
  )

describe('#72 the IRS and its processor by their own names are federal taxes', () => {
  goldenTest.each([
    'Internal Revenue Service',
    'the internal revenue service',
    'Internal Revenue Service payment',
    'Pay1040',
    'pay1040.com',
    'Internal Revenue Services',
    'https://www.pay1040.com',
    'https://pay1040.com/',
    'https://www.irs.gov',
    'http://irs.gov',
  ])('#72a "%s" says what the card nets after the fee', (typed) => {
    expect(isFederalTax(place(typed))).toBe(true)
    expect(answer(typed, [DOUBLE]).taxNet).toEqual(
      answer('IRS', [DOUBLE]).taxNet,
    )
    expect(answer(typed, [DOUBLE]).taxNet?.headline).toBe(
      'Nets about 0.25% after the IRS fee',
    )
  })

  goldenTest('#72b a year of them counts what is left after the fee', () => {
    const year = (what: string) =>
      simulateWallet(
        catalog,
        walletOf(DOUBLE),
        resolveSpendLines(catalog, [spendLineFor(catalog, what, 1000)]),
        DATE,
        [DOUBLE],
      ).rewards
    expect(year('Internal Revenue Service')).toBeCloseTo(30)
    expect(year('Pay1040')).toBeCloseTo(30)
  })

  goldenTest('#72c another tax office is still not federal', () => {
    expect(isFederalTax(place('franchise tax board'))).toBe(false)
    expect(isFederalTax(place('property tax'))).toBe(false)
    expect(place('https://www.ftb.ca.gov').category).toBe('government.taxes')
    expect(isFederalTax(place('https://www.ftb.ca.gov'))).toBe(false)
  })

  goldenTest('#72d an address that only looks like one is not', () => {
    for (const typed of [
      'https://irs.gov.example.com',
      'https://irs.gov@example.com',
      'https://pay1040.example.com',
    ])
      expect(place(typed).source).toBe('none')
  })
})
