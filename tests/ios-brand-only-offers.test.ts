import { beforeAll, expect, test } from 'vitest'
import { bigPurchase, nextCard, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { SCORE_TODAY as today } from './golden/score-wallets.ts'

const wallet = {
  version: 1,
  valuations: {},
  memberships: [],
  cards: [{ id: 'citi-double-cash' }],
}
const CARNIVAL = 'barclays-carnival-rewards-mastercard'
const ROYAL_ONE = 'bank-of-america-royal-one'
const SAPPHIRE = 'chase-sapphire-preferred'

beforeAll(async () => {
  useCatalog(await loadCatalog())
})

test('a next card whose bonus is spendable at one brand says so beside its terms', () => {
  const { rows } = nextCard({ wallet, all: true, today })
  const terms = (id: string) => rows.find((r) => r.card.id === id)?.offerShort
  expect(terms(CARNIVAL)).toMatch(
    /^50,000 points after .* · Carnival Cruise Line only$/,
  )
  expect(terms(ROYAL_ONE)).toMatch(
    /^30,000 points after .* · Royal Caribbean Group only$/,
  )
  expect(terms(SAPPHIRE)).not.toMatch(/ only$/)
})

test('Big purchase names the brand beside what such a bonus is worth', () => {
  const { rows } = bigPurchase({
    wallet,
    amount: 5000,
    months: 3,
    all: true,
    today,
  })
  const worth = (id: string) => rows.find((r) => r.card.id === id)?.worth
  expect(worth(CARNIVAL)).toBe(
    'Worth $500 at 1¢ each, no fee the first year · Carnival Cruise Line only.',
  )
  expect(worth(ROYAL_ONE)).toBe(
    'Worth $300 at 1¢ each, no fee the first year · Royal Caribbean Group only.',
  )
  expect(worth(SAPPHIRE)).not.toMatch(/ only\.$/)
})
