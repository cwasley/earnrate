import { describe, expect, test } from 'vitest'
import { addsStep, tabFor, tabHash } from '../site/tabs.ts'

describe("the home page's address", () => {
  test('names the tab, and the search on At a store', () => {
    expect(tabHash('wallet', 'Costco', true)).toBe('#wallet')
    expect(tabHash('spending', '', false)).toBe('#spending')
    expect(tabHash('best', 'whole foods', false)).toBe('#best=whole+foods')
    expect(tabHash('best', '', true)).toBe('#best')
    expect(tabHash('best', '', false)).toBe('')
  })

  test('opens again on the tab it names', () => {
    for (const holds of [true, false])
      for (const tab of ['best', 'spending', 'wallet'] as const)
        expect(tabFor(tabHash(tab, '', holds), holds)).toBe(tab)
  })
})

describe('steps Back returns to', () => {
  test('a chip, a search sent or a tab adds one', () => {
    expect(addsStep('sent', false, '/#best=Groceries', '/#best=Gas')).toBe(true)
    expect(addsStep('sent', true, '/#best=Costco', '/#spending')).toBe(true)
  })

  test('typing adds one step for its first answer, then rewrites it', () => {
    expect(addsStep('typed', false, '/#best=Gas', '/#best=Costco')).toBe(true)
    expect(addsStep('typed', true, '/#best=Costco', '/#best=Delta')).toBe(false)
  })

  test('Back and a link only rewrite the address', () => {
    expect(addsStep('none', false, '/#wallet&add=amex-gold', '/#wallet')).toBe(
      false,
    )
  })

  test('the same answer again adds nothing', () => {
    expect(addsStep('sent', false, '/#best=Gas', '/#best=Gas')).toBe(false)
  })
})
