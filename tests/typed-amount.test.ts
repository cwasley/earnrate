import { describe, expect, test } from 'vitest'
import { askedPurchase as asked } from '../site/app/typed-amount.ts'
import { loadCatalog } from '../src/data/load.ts'

const catalog = await loadCatalog()
const askedPurchase = (text: string) => asked(catalog, text)

describe('an amount typed in the search box', () => {
  test('"starbucks -5" says the amount can\'t be negative, as the CLI does, and answers for Starbucks', () => {
    expect(askedPurchase('starbucks -5')).toEqual({
      merchant: 'starbucks',
      amount: null,
      problem: "An amount can't be negative (-5).",
    })
    expect(askedPurchase('starbucks -5.50').problem).toBe(
      "An amount can't be negative (-5.50).",
    )
  })

  test('a zero amount says it must be more than $0, as the CLI does', () => {
    expect(askedPurchase('starbucks 0')).toEqual({
      merchant: 'starbucks',
      amount: null,
      problem: 'The amount must be more than $0.',
    })
    expect(askedPurchase('$0 at starbucks').problem).toBe(
      'The amount must be more than $0.',
    )
  })

  test('a usable amount, no amount or a store named with a number says nothing', () => {
    expect(askedPurchase('starbucks 5')).toEqual({
      merchant: 'starbucks',
      amount: 5,
      problem: null,
    })
    expect(askedPurchase('$50 at costco').amount).toBe(50)
    expect(askedPurchase('starbucks abc')).toEqual({
      merchant: 'starbucks abc',
      amount: null,
      problem: null,
    })
    expect(askedPurchase('76').problem).toBeNull()
    expect(askedPurchase('-5').problem).toBeNull()
    expect(askedPurchase('7-eleven').problem).toBeNull()
    expect(askedPurchase('starbucks 1e9').problem).toBeNull()
  })
})
