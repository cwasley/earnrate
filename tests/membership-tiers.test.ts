import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { tierGroups } from '../src/engine/memberships.ts'
import { highestTier, oneTierEach } from '../site/app/tiers.ts'

const catalog = await loadCatalog()
const bofa = tierGroups(catalog).find(
  (g) => g.group === 'bofa-preferred-rewards',
)

test('BofA tiers are offered lowest first', () => {
  expect(bofa?.tiers.map((t) => t.id)).toEqual([
    'bofa-rewards-member',
    'bofa-rewards-preferred-plus',
    'bofa-rewards-preferred-honors',
    'bofa-rewards-premier',
  ])
})

test('a wallet with several tiers saved shows the highest', () => {
  const ids = bofa?.tiers.map((t) => t.id) ?? []
  expect(
    highestTier(ids, [
      'bofa-rewards-premier',
      'bofa-rewards-member',
      'bofa-rewards-preferred-plus',
    ]),
  ).toBe('bofa-rewards-premier')
  expect(highestTier(ids, ['costco'])).toBeUndefined()
})

test('saving memberships keeps only the highest tier of each group', () => {
  expect(
    oneTierEach(catalog, [
      'bofa-rewards-member',
      'costco',
      'bofa-rewards-preferred-honors',
      'bofa-rewards-preferred-plus',
      'usbank-smartly-25',
    ]),
  ).toEqual(['costco', 'bofa-rewards-preferred-honors', 'usbank-smartly-25'])
})
