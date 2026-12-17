import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { costcoTravelLines } from '../src/engine/costco-travel.ts'

const catalog = await loadCatalog()

test('a Costco Travel answer names the Executive reward and the Shop Card', () => {
  expect(costcoTravelLines(catalog, 'costco-travel', [])).toEqual({
    executive: false,
    reward:
      "Executive members also earn Costco's 2% reward on qualifying charges after the trip, up to $1,250 a year. Not on taxes, port charges, gratuities or some other charges.",
    shopCard:
      "If your booking comes with a Digital Costco Shop Card, it's emailed about 10 days after the trip starts.",
  })
})

test('for an Executive member, the reward is theirs', () => {
  const lines = costcoTravelLines(catalog, 'costco-travel', [
    'costco',
    'costco-executive',
  ])
  expect(lines?.executive).toBe(true)
  expect(lines?.reward).toMatch(/^Your Executive membership also earns/)
})

test('only on Costco Travel', () => {
  expect(costcoTravelLines(catalog, 'costco', ['costco-executive'])).toBeNull()
  expect(costcoTravelLines(catalog, null, [])).toBeNull()
})
