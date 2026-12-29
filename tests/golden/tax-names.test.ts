import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { isFederalTax } from '../../src/engine/federal-tax.ts'
import { recommend } from '../../src/engine/recommend.ts'
import {
  resolveSpendLines,
  simulateWallet,
  spendLineFor,
} from '../../src/engine/simulate.ts'
import { resolveLine } from '../../src/import/analyze.ts'
import { resolvePlace, splitPurchaseText } from '../../src/merchants/resolve.ts'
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

describe('#83 a federal tax by its form, collector or kind', () => {
  const FEDERAL = [
    '1040',
    'Pay 1040',
    'form 1040',
    '1040-ES',
    'payUSAtax',
    'US Internal Revenue Service',
    'Internal Revenue Service (IRS)',
    'PAY1040 IRS TAX',
    'IRS USATAXPYMT',
    'federal estimated tax',
    'IRS quarterly estimated',
    'federal taxes owed',
    'pay my federal taxes owed',
    'self employment tax',
    'self-employment taxes',
    'self employment tax in california',
  ]
  goldenTest.each(FEDERAL)('#83a "%s" nets what "IRS" does', (typed) => {
    expect(isFederalTax(place(typed))).toBe(true)
    expect(answer(typed, [DOUBLE]).taxNet).toEqual(
      answer('IRS', [DOUBLE]).taxNet,
    )
  })

  goldenTest('#83b as spending they are all the one line of taxes', () => {
    const lines = resolveSpendLines(
      catalog,
      FEDERAL.map((what) => spendLineFor(catalog, what, 100)),
    )
    expect(lines).toMatchObject([
      { label: 'Taxes', monthly: 100 * FEDERAL.length },
    ])
  })

  goldenTest.each([
    'ACI Payments',
    'aci payments irs',
    'EFTPS',
    'HOA',
    'hoa fees',
    'state estimated tax',
    'california estimated tax',
    'state 1040',
    'federal and state taxes',
    'sales tax',
    'federal',
    'federal student loan',
    'Federal Donuts',
    'Federal Tax Service',
    '1040 Bar & Grill',
    '1040 Tax Prep',
    'Pay 1040 Tax Service',
    'IRS Tax Relief Services',
  ])('#83c "%s" is still unknown', (typed) => {
    expect(place(typed).source).toBe('none')
    expect(isFederalTax(place(typed))).toBe(false)
  })

  goldenTest(
    '#83d a form’s number is an amount only after another name',
    () => {
      const split = (typed: string) => splitPurchaseText(catalog, typed)
      expect(split('pay 1040')).toEqual({ merchant: 'pay 1040', amount: null })
      expect(split('form 1040 $500')).toEqual({
        merchant: 'form 1040',
        amount: 500,
      })
      expect(split('irs 1040')).toEqual({ merchant: 'irs', amount: 1040 })
      expect(split('starbucks 1040')).toEqual({
        merchant: 'starbucks',
        amount: 1040,
      })
    },
  )

  goldenTest('#83e a statement’s line too', () => {
    const known = (description: string) =>
      resolveLine(catalog, {
        date: DATE,
        description,
        amount: 500,
        issuerCategory: null,
        category: null,
      }).known
    expect(isFederalTax(known('PAY1040 IRS TAX'))).toBe(true)
    expect(isFederalTax(known('IRS USATAXPYMT'))).toBe(true)
    expect(known('ACI PAYMENTS INC').source).toBe('none')
  })

  goldenTest.each([
    'school tax',
    'School taxes',
    'my school tax',
    'school tax bill',
    'school tax payment',
  ])('#83f "%s" is a local tax, not the IRS’s', (typed) => {
    expect(place(typed)).toMatchObject({
      source: 'category',
      category: 'government.taxes',
    })
    expect(isFederalTax(place(typed))).toBe(false)
    expect(answer(typed, [DOUBLE])).toMatchObject({
      taxNet: null,
      warnings: answer('property tax', [DOUBLE]).warnings,
    })
  })

  goldenTest(
    '#83g as spending it is one line with the other local taxes',
    () => {
      const lines = resolveSpendLines(
        catalog,
        ['school tax', 'property tax', 'taxes'].map((what) =>
          spendLineFor(catalog, what, 100),
        ),
      )
      expect(lines).toMatchObject([
        { label: 'Other taxes', monthly: 200 },
        { label: 'Taxes', monthly: 100 },
      ])
    },
  )

  goldenTest.each(['car registration', 'Vehicle registration'])(
    '#83h "%s" is paid to a government office, as at the DMV',
    (typed) => {
      expect(place(typed)).toMatchObject({
        source: 'category',
        category: 'government',
      })
      expect(answer(typed, [DOUBLE]).warnings).toEqual(
        answer('dmv', [DOUBLE]).warnings,
      )
    },
  )
})
