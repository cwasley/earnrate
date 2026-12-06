import { describe, expect, test } from 'vitest'
import { shownMemberships } from '../site/app/memberships-shown.ts'

const item = (...ids: string[]) => ({ ids })
const PRIME = item('amazon-prime')
const COSTCO = item('costco')
const SAMS = item('sams-club')
const WHOLE = item('whole-foods')
const BOFA = item('bofa-preferred', 'bofa-honors')
const ALL = [PRIME, COSTCO, SAMS, WHOLE, BOFA]

describe('the memberships the filters show before "more"', () => {
  test('with none ticked or used, the first three', () => {
    expect(shownMemberships(ALL, [], [])).toEqual({
      shown: [PRIME, COSTCO, SAMS],
      more: [WHOLE, BOFA],
    })
  })

  test('ones ticked or used by saved cards, in their own order', () => {
    expect(shownMemberships(ALL, ['whole-foods'], ['amazon-prime'])).toEqual({
      shown: [PRIME, WHOLE],
      more: [COSTCO, SAMS, BOFA],
    })
  })

  test('a group of tiers shows when any tier is held', () => {
    expect(shownMemberships(ALL, ['bofa-honors'], []).shown).toEqual([BOFA])
  })

  test('nothing hides when every one is relevant', () => {
    expect(
      shownMemberships([PRIME, COSTCO], ['amazon-prime'], ['costco']).more,
    ).toEqual([])
  })
})
